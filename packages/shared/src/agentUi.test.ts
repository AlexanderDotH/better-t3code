import { describe, expect, it } from "vite-plus/test";

import { AGENT_APP_TRANSFER_MAX_TIMEOUT_MS, AgentAppId, ThreadId } from "@t3tools/contracts";

import { agentAppBlocksToNames, parseAgentAppBlock, splitAgentAppBlocks } from "./agentUi.ts";
import {
  AGENT_UI_FUNCTIONS,
  AGENT_UI_PROMPT_SECTION,
  answerAgentUiManual,
} from "./agentUiLibrary.ts";
import {
  agentAppInitialState,
  agentUiAgentStartInput,
  agentUiAgentStatusThreadId,
  createAgentUiRecordTools,
  agentUiFileTextResult,
  agentUiRequestInput,
} from "./agentUiTools.ts";

const WEATHER = `name: Weather board
description: Seven day forecast for a city
hosts: api.open-meteo.com, API.Example.com
credentials: OPENWEATHER_KEY (OpenWeather API key), PLAIN
---
root = Stack([title])
title = Heading("Weather")`;

describe("parseAgentAppBlock", () => {
  it("reads the header and keeps the document after the separator", () => {
    expect(parseAgentAppBlock(WEATHER)).toEqual({
      name: "Weather board",
      description: "Seven day forecast for a city",
      hosts: ["api.open-meteo.com", "api.example.com"],
      credentials: [
        { name: "OPENWEATHER_KEY", label: "OpenWeather API key" },
        { name: "PLAIN", label: "PLAIN" },
      ],
      agents: false,
      document: 'root = Stack([title])\ntitle = Heading("Weather")',
    });
  });

  it("returns what is known while the header streams in", () => {
    expect(parseAgentAppBlock("name: Weather board\ndescr")).toEqual({
      name: "Weather board",
      description: "",
      hosts: [],
      agents: false,
      credentials: [],
      document: "",
    });
    expect(parseAgentAppBlock("")).toMatchObject({ name: "", document: "" });
  });

  it("rejects a header that is not key and value lines, or has no name", () => {
    expect(parseAgentAppBlock('root = Stack([a])\na = Text("x")')).toBeNull();
    expect(parseAgentAppBlock("description: no name\n---\nroot = Stack([])")).toBeNull();
  });
});

describe("answerAgentUiManual validate", () => {
  const validate = (document: string) => answerAgentUiManual({ action: "validate", document });

  it("accepts a valid document, including the helper functions and the logic example", () => {
    expect(validate('root = Stack([title])\ntitle = Heading("Hi")')).toBe("Valid.");
    expect(validate("root = Stack([t])\nt = Text(@FormatBytes(@Sum([1, 2])))")).toBe("Valid.");
    const logic = answerAgentUiManual({ action: "logic" });
    expect(validate(logic.split("```openui\n")[1]!.split("\n```")[0]!)).toBe("Valid.");
    expect(validate("root = Stack([t])\nt = Text(@Bogus(1))")).toContain(
      'Unknown function "@Bogus"',
    );
  });

  it("gives both manual and offline sessions a single savable, valid app example", () => {
    for (const reference of [answerAgentUiManual({ action: "apps" }), AGENT_UI_PROMPT_SECTION]) {
      const blocks = splitAgentAppBlocks(reference).flatMap((part) =>
        "app" in part ? [part.app] : [],
      );
      expect(blocks).toHaveLength(1);
      expect(blocks[0]).toMatchObject({ agents: true, hosts: [], credentials: [] });
      const body = reference.split("```openui-app\n")[1]!.split("\n```")[0]!;
      expect(validate(body)).toBe("Valid.");
    }
  });

  it("reports unknown components, undefined names and unreachable ones", () => {
    const out = validate('root = Stack([a, b])\na = Fancy("x")\nc = Text("z")');
    expect(out).toContain('error: a: Unknown component "Fancy"');
    expect(out).toContain("error: b is used but never defined");
    expect(out).toContain("warning: c is not reachable from root");
  });

  it("checks an app header against the hosts and credentials the document uses", () => {
    const out = validate(
      'name: Board\nhosts: api.a.com\n---\nroot = Stack([t])\nd = Query("http", {method: "GET", url: "https://api.b.com", headers: {k: "{{KEY}}"}}, {})\nt = Text("x")',
    );
    expect(out).toContain("error: app header: {{KEY}} is not declared under credentials");
    expect(out).toContain("error: app header: api.b.com is not declared under hosts");
  });
});

describe("splitAgentAppBlocks", () => {
  it("finds complete apps in a message, also behind a longer fence, and leaves the rest as text", () => {
    const app = `${WEATHER}\nnote = Text("\`\`\`")`;
    const text = `Change:\n\n\`\`\`\`openui-app\n${app}\n\`\`\`\`\nThanks`;
    expect(splitAgentAppBlocks(text)).toEqual([
      { start: 0, text: "Change:\n\n" },
      { start: 9, app: parseAgentAppBlock(app) },
      { start: text.length - 7, text: "\nThanks" },
    ]);
    expect(agentAppBlocksToNames(text)).toBe("Change:\n\nWeather board\nThanks");
    const unfinished = "```openui-app\nname: Weather board";
    expect(splitAgentAppBlocks(unfinished)).toEqual([{ start: 0, text: unfinished }]);
  });
});

describe("AGENT_UI_FUNCTIONS", () => {
  const call = (name: string, args: Record<string, unknown>) =>
    AGENT_UI_FUNCTIONS.find((fn) => fn.name === name)!.fn(args as never);

  it("search, group and format the way the manual describes", () => {
    const rows = [
      { title: "Apple", owner: { name: "Ann" } },
      { title: "Pear", owner: { name: "Bob" } },
      { title: "apple pie", owner: { name: "Ann" } },
    ];
    expect(call("Search", { array: rows, query: "APP", fields: ["title"] })).toHaveLength(2);
    expect(call("Search", { array: rows, query: "bob" })).toEqual([]);
    expect(call("Search", { array: rows, query: "bob", fields: ["owner.name"] })).toHaveLength(1);
    expect(call("GroupCount", { array: rows, field: "owner.name" })).toEqual([
      { key: "Ann", count: 2 },
      { key: "Bob", count: 1 },
    ]);
    expect(call("Percent", { part: 1, total: 3, decimals: 1 })).toBe(33.3);
    expect(call("Percent", { part: 1, total: 0 })).toBe(0);
    expect(call("FormatBytes", { bytes: 1536 })).toBe("1.5 KB");
    expect(call("ParseJson", { value: "{bad" })).toBeNull();
  });
});

describe("agent UI tool mapping", () => {
  const id = AgentAppId.make("app-1");

  it("maps http, file_text and agent calls the way the manual describes", () => {
    expect(
      agentUiRequestInput(id, {
        method: "post",
        url: " https://api.example.com/x ",
        headers: { Authorization: "Bearer {{TOKEN}}", "X-Count": 3, Skip: null },
        body: { q: "berlin" },
        saveAs: "out.json",
        timeoutMs: 999_999,
      }),
    ).toEqual({
      id,
      method: "POST",
      url: "https://api.example.com/x",
      headers: { Authorization: "Bearer {{TOKEN}}", "X-Count": "3" },
      body: { q: "berlin" },
      saveAs: "out.json",
      timeoutMs: AGENT_APP_TRANSFER_MAX_TIMEOUT_MS,
    });
    expect(agentUiRequestInput(id, { method: "TRACE", url: "https://a.example" })).toBeNull();
    expect(agentUiRequestInput(id, { method: "GET" })).toBeNull();

    const read = {
      file: { name: "a", sizeBytes: 1, mimeType: "", uploadedAt: "" },
      text: "hi",
      truncated: true,
      nextOffset: 2,
    };
    expect(agentUiFileTextResult(read as never, { name: "a" })).toBe("hi");
    expect(agentUiFileTextResult(read as never, { name: "a", offset: 0 })).toEqual({
      text: "hi",
      nextOffset: 2,
    });
    expect(agentUiAgentStatusThreadId({ threadId: " " })).toBeNull();
    expect(agentUiAgentStartInput(id, { prompt: "" })).toBeNull();
  });

  it("maps record calls, flattens records and refuses names the server would", async () => {
    const record = { id: "r", data: { id: "x", title: "A" }, createdAt: "c", updatedAt: "u" };
    const sent: unknown[] = [];
    const answer =
      <A>(value: A) =>
      async (input: unknown) => {
        sent.push(input);
        return value;
      };
    const tools = createAgentUiRecordTools({
      appId: id,
      assertSupported: () => undefined,
      unreadable: () => {
        throw new Error("unreadable");
      },
      list: answer({ records: [record] }),
      save: answer(record),
      remove: answer({ deleted: true }),
    });
    const flat = { id: "r", title: "A", createdAt: "c", updatedAt: "u" };

    expect(
      await tools.records({
        collection: "notes",
        where: { book: "Work", done: false, gone: undefined },
        orderBy: "updatedAt",
        descending: true,
        limit: 9_999,
        offset: 0,
      }),
    ).toEqual([flat]);
    expect(await tools.record_save({ collection: "notes", id: "", data: { a: 1 } })).toEqual(flat);
    expect(await tools.record_delete({ collection: "notes", id: "r" })).toEqual({ deleted: true });
    expect(sent).toEqual([
      {
        id,
        collection: "notes",
        where: { book: "Work", done: false },
        orderBy: "updatedAt",
        descending: true,
        limit: 1_000,
      },
      { id, collection: "notes", data: { a: 1 } },
      { id, collection: "notes", recordId: "r" },
    ]);

    await expect(tools.records({ collection: "my notes" })).rejects.toThrow("unreadable");
    await expect(tools.records({ collection: "n", where: { "a') --": 1 } })).rejects.toThrow();
    await expect(tools.record_save({ collection: "n", data: "text" })).rejects.toThrow();
    await expect(tools.record_delete({ collection: "n", id: "" })).rejects.toThrow();
    expect(sent).toHaveLength(3);
  });

  it("restores a single job binding without overwriting independent queries", () => {
    const jobs = [{ threadId: ThreadId.make("app-job:latest"), startedAt: 1 }];
    const query = 'status = Query("agent_status", {threadId: $task}, {}, 5)';
    const state = { $topic: "weather" };
    expect(agentAppInitialState(query, state, jobs)).toEqual({ ...state, $task: "app-job:latest" });
    expect(
      agentAppInitialState(
        query + '\nother = Query("agent_status", {threadId: $other}, {})',
        state,
        jobs,
      ),
    ).toBe(state);
  });

  it("reads the agents header line", () => {
    expect(parseAgentAppBlock("name: A\nagents: yes\n---\nroot = Stack([])")?.agents).toBe(true);
    expect(parseAgentAppBlock("name: A\nagents: TRUE\n---\nroot = Stack([])")?.agents).toBe(true);
    expect(parseAgentAppBlock("name: A\nagents: maybe\n---\nroot = Stack([])")?.agents).toBe(false);
  });
});
