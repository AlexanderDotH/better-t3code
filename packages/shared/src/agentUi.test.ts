import { evaluate, parseExpression, tokenize } from "@openuidev/lang-core";
import { describe, expect, it } from "vite-plus/test";
import * as z from "zod";

import {
  AGENT_APP_TRANSFER_MAX_TIMEOUT_MS,
  AgentAppId,
  ArchiveCommand,
  ArchiveQuery,
  ThreadId,
  type ArchiveQueryResult,
} from "@t3tools/contracts";

import { agentAppBlocksToNames, parseAgentAppBlock, splitAgentAppBlocks } from "./agentUi.ts";
import { createArchiveList, type ArchivePage } from "./agentUiArchiveList.ts";
import {
  AGENT_UI_FUNCTIONS,
  AGENT_UI_PROMPT_SECTION,
  answerAgentUiManual,
} from "./agentUiLibrary.ts";
import {
  agentAppInitialState,
  agentUiAgentStartInput,
  agentUiAgentStatusThreadId,
  archiveSearchHits,
  agentUiArchiveCommand,
  agentUiArchiveQuery,
  createAgentUiArchiveTools,
  createAgentUiRecordTools,
  createArchiveMediaLinks,
  plainFenceMarkdown,
  agentUiFileTextResult,
  agentUiRequestInput,
} from "./agentUiTools.ts";

const WEATHER = `name: Weather board
description: Seven day forecast for a city
hosts: api.open-meteo.com, API.Example.com
credentials: OPENWEATHER_KEY (OpenWeather API key), PLAIN
permissions: archive, Media, root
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
      permissions: ["archive", "media"],
      document: 'root = Stack([title])\ntitle = Heading("Weather")',
    });
  });

  it("returns what is known while the header streams in", () => {
    expect(parseAgentAppBlock("name: Weather board\ndescr")).toEqual({
      name: "Weather board",
      description: "",
      hosts: [],
      agents: false,
      permissions: [],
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

  it("accepts an optional numeric fifth argument for maps in chat and saved apps", () => {
    const document = 'root = Stack([Map([{lat: 49, lon: 12}], "Route", true, null, 560)])';
    expect(validate(document)).toBe("Valid.");
    expect(validate(`name: Route\ndescription: A map of the route\n---\n${document}`)).toBe(
      "Valid.",
    );
    expect(validate(document.replace(", null, 560", ""))).toBe("Valid.");
    expect(validate(document.replace("560", '"560px"'))).toContain(
      'field "/height" expects number but got string',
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

describe("archive documents", () => {
  const manual = answerAgentUiManual({ action: "archive" });
  const validate = (header: string, body: string) =>
    answerAgentUiManual({
      action: "validate",
      document: `name: A\ndescription: B\n${header}\n---\nroot = Stack([t])\n${body}`,
    });
  const ask =
    'go = Mutation("archive_do", {action: "ask", question: "?"})\nt = Button("Ask", Action([@Run(go)]))';

  it("teaches every view and action in a manual of its own, with a valid example", () => {
    const names = [
      ...ArchiveQuery.members.map(({ fields }) => fields.view.literal),
      ...ArchiveCommand.members.map(({ fields }) => fields.action.literal),
    ];
    expect(names.filter((name) => !manual.includes(name))).toEqual([]);
    const example = manual.split("```openui-app\n")[1]!.split("\n```")[0]!;
    expect(answerAgentUiManual({ action: "validate", document: example })).toBe("Valid.");
    expect(answerAgentUiManual({ action: "apps" })).toContain('action "archive"');
    expect(AGENT_UI_PROMPT_SECTION).not.toMatch(/archive/i);
  });

  it("refuses archive calls the header does not ask permission for", () => {
    const read = 'd = Query("archive", {view: "chats"}, {})\nt = Text(d.view)';
    expect(validate("permissions: archive", read)).toBe("Valid.");
    expect(validate("agents: yes", read)).toContain("archive needs archive in the `permissions:`");
    expect(validate("permissions: archive", ask)).toContain("ask needs background");
    expect(validate("permissions: archive, background", ask)).toBe("Valid.");
    const rewrite =
      'go = Mutation("archive_do", {action: "rewrite-reports"})\nt = Button("Go", Action([@Run(go)]))';
    expect(validate("permissions: archive", rewrite)).toContain("needs background");
    const queue = (control: string) =>
      validate(
        "permissions: archive",
        `q = Mutation("archive_do", {action: "queue", control: ${control}})\nt = Button("Go", Action([@Run(q)]))`,
      );
    expect(queue('"pause"')).toBe("Valid.");
    expect(queue('"retry"')).toContain("needs background");
  });

  it("reports a permission it does not know, or one that lacks what it needs", () => {
    expect(validate("permissions: archive, files", 't = Text("x")')).toContain(
      "unknown permission files",
    );
    expect(validate("permissions: media", 't = Text("x")')).toContain("need archive too");
    expect(validate("permissions: archive, transcription", 't = Text("x")')).toContain(
      "transcription needs ASSEMBLYAI_API_KEY",
    );
  });

  it("checks views, actions and their members against the contract", () => {
    const query = (args: string) =>
      validate("permissions: archive", `d = Query("archive", ${args}, {})\nt = Text(d.view)`);
    expect(query('{view: "message"}')).toContain('d: unknown view "message"');
    expect(query('{view: "messages", search: "x"}')).toContain("d: messages has no search");
    expect(query('{view: "compare", from: "a"}')).toContain("d: compare needs to");
    expect(query('{view: $on ? "chats" : ""}')).not.toContain("error: d:");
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

  it("gives the fallback for what a document finds empty or not at all", () => {
    const functions = Object.fromEntries(
      AGENT_UI_FUNCTIONS.map(({ name, params, fn }) => [
        name,
        { name, params: z.toJSONSchema(params as z.ZodType), fn } as never,
      ]),
    );
    const run = (expression: string) =>
      evaluate(parseExpression(tokenize(expression)), {
        getState: () => null,
        resolveRef: () => null,
        functions,
      });
    for (const value of ["null", '""', '{known: "a"}["unknown"]']) {
      expect(run(`@Default(${value}, "fallback")`)).toBe("fallback");
    }
    expect(run('@Default("value", "fallback")')).toBe("value");
  });
});

describe("createArchiveList", () => {
  const page = (query: Record<string, unknown>, total = 10): ArchivePage => {
    const offset = Number(query.offset ?? 4);
    const length = Math.min(Number(query.limit), total - offset);
    return { query, total, offset, items: Array.from({ length }, (_, index) => offset + index) };
  };

  it("grows at both ends around a found message, leaving out the filters that page ignored", async () => {
    const asked: Array<Record<string, unknown>> = [];
    const list = createArchiveList(
      page({ view: "messages", snapshotId: "s", around: 5, text: "word", limit: 3 }),
      (query) => {
        asked.push(query);
        return Promise.resolve(page(query));
      },
    );
    await Promise.all([list.load("before"), list.load("before"), list.load("after")]);
    await list.load("before");
    await list.load("before");
    expect(asked).toEqual([
      { view: "messages", snapshotId: "s", offset: 1, limit: 3 },
      { view: "messages", snapshotId: "s", offset: 7, limit: 3 },
      { view: "messages", snapshotId: "s", offset: 0, limit: 1 },
    ]);
    expect(list.getState()).toEqual({
      offset: 0,
      total: 10,
      items: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
      before: "idle",
      after: "idle",
    });
  });

  it("keeps what it has when a page fails, and reads it on the next try", async () => {
    let answer: Promise<unknown> = Promise.reject(new Error("offline"));
    const list = createArchiveList(page({ view: "media", offset: 0, limit: 4 }), () => answer);
    await list.load("after");
    expect(list.getState()).toMatchObject({ items: [0, 1, 2, 3], after: "failed" });
    answer = Promise.resolve(page({ offset: 4, limit: 4 }));
    await list.load("after");
    expect(list.getState()).toMatchObject({ items: [0, 1, 2, 3, 4, 5, 6, 7], after: "idle" });
    answer = Promise.resolve({ ...page({ offset: 4, limit: 4 }), items: ["new", 5, 6, 7] });
    await list.refresh(3, 4);
    expect(list.getState().items).toEqual([0, 1, 2, 3, "new", 5, 6, 7]);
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

  it("maps archive calls, where unset members say nothing and an empty person is an answer", () => {
    expect(
      agentUiArchiveQuery({
        view: "messages",
        query: "",
        person: null,
        around: undefined,
        offset: -20,
        limit: 900,
      }),
    ).toEqual({ view: "messages", offset: 0, limit: 200 });
    expect(agentUiArchiveQuery({ view: "" })).toBe("idle");
    expect(agentUiArchiveQuery({ view: "chat", chatId: "" })).toBe("idle");
    expect(agentUiArchiveQuery({ view: "compare", from: "a", to: "" })).toBe("idle");
    expect(agentUiArchiveQuery({ view: "everything" })).toBeNull();
    expect(
      agentUiArchiveCommand({ action: "assign", importId: "i", sender: "Kim", person: "" }),
    ).toEqual({ action: "assign", importId: "i", sender: "Kim", person: null });
    expect(agentUiArchiveCommand({ action: "ask", chatId: "", question: " Why? " })).toEqual({
      action: "ask",
      question: "Why?",
    });
    expect(agentUiArchiveCommand({ action: "ask", question: "" })).toBeNull();
  });

  it("asks an idle archive rarely, a busy one at the document's pace, and keeps what it showed", async () => {
    let time = 0;
    let answer: () => unknown = () => ({ view: "imports", current: null, snapshots: [] });
    const asked: string[] = [];
    const failures: unknown[] = [];
    const { tools, refresh } = createAgentUiArchiveTools({
      appId: id,
      assertSupported: () => undefined,
      unreadable: () => {
        throw new Error("unreadable");
      },
      query: async ({ query }) => {
        asked.push(query.view);
        return answer() as ArchiveQueryResult;
      },
      command: async () => ({ importId: "i" }),
      errorText: (error) => (error as Error).message,
      onFailure: (error) => failures.push(error),
      now: () => time,
    });
    const poll = (view: string) => tools.archive({ view });

    await poll("imports");
    time += 3_000;
    const idle = await poll("imports");
    expect(asked).toEqual(["imports"]);

    await tools.archive_do({ action: "cancel", importId: "i" });
    const running = { view: "imports", current: { status: "parsing" }, snapshots: [] };
    answer = () => running;
    expect(await poll("imports")).toBe(running);
    time += 3_000;
    await poll("imports");
    expect(asked).toHaveLength(3);

    await poll("chats");
    answer = () => idle;
    await poll("imports");
    // The import ended, so the other views are asked again although they are recent.
    await poll("chats");
    expect(asked.slice(3)).toEqual(["chats", "imports", "chats"]);

    answer = () => {
      throw new Error("offline");
    };
    refresh();
    expect(await poll("imports")).toBe(idle);
    expect(await poll("queue")).toEqual({ view: "error", message: "offline" });
    expect(failures.at(-1)).toEqual(new Error("offline"));
    expect(await poll("")).toBeNull();
    expect(asked).toHaveLength(8);
  });

  it("marks what a search found in a message, or shows where else it was found", () => {
    const parts = (text: string, excerpt: string | null) => archiveSearchHits({ text, excerpt });
    expect(parts("Ab ans Meer\nans (Nord)Meer", "Ab **ans** Meer")).toEqual({
      text: [
        { text: "Ab ", isHit: false },
        { text: "ans", isHit: true },
        { text: " Meer\n", isHit: false },
        { text: "ans", isHit: true },
        { text: " (Nord)Meer", isHit: false },
      ],
      elsewhere: null,
    });
    expect(parts("", "… am **Strand** (laut)")).toEqual({
      text: [{ text: "", isHit: false }],
      elsewhere: [
        { text: "… am ", isHit: false },
        { text: "Strand", isHit: true },
        { text: " (laut)", isHit: false },
      ],
    });
    expect(parts("plain **bold**", null).text).toEqual([{ text: "plain **bold**", isHit: false }]);
  });

  it("signs a file once, again before the link expires or fails, and after an error", async () => {
    let time = 0;
    let fails = false;
    const read: string[] = [];
    const link = createArchiveMediaLinks({
      now: () => time,
      read: async (mediaId, variant) => {
        read.push(`${mediaId}:${variant}`);
        if (fails) throw new Error("offline");
        return { url: `/${read.length}`, mimeType: "", kind: "image", expiresAt: time + 600_000 };
      },
    });
    const [first, same] = await Promise.all([link("m", "original"), link("m", "original")]);
    expect(same.url).toBe(first.url);
    await link("m", "thumbnail");
    expect(read).toEqual(["m:original", "m:thumbnail"]);

    time = 590_000;
    expect((await link("m", "original")).url).toBe("/3");
    expect((await link("m", "original", true)).url).toBe("/4");

    fails = true;
    await expect(link("n", "original")).rejects.toThrow("offline");
    fails = false;
    expect((await link("n", "original")).url).toBe("/6");
  });

  it("strips what would turn a code block of a model answer into a chart or an app", () => {
    expect(
      plainFenceMarkdown(
        "```vega-lite\n{}\n```\n> - ~~~openui `x`\r\n> - ~~~\n1. ````mermaid\n````\nuse ```x``` here",
      ),
    ).toBe("```\n{}\n```\n> - ~~~\r\n> - ~~~\n1. ````\n````\nuse ```x``` here");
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
