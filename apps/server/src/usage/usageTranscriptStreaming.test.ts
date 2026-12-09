// @effect-diagnostics nodeBuiltinImport:off - exercise the real byte reader.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "@effect/vitest";

import { TEST_FORMATS } from "./usageTestFormats.ts";
import { UsageAggregator } from "./usageAggregation.ts";
import {
  readTranscriptRecords as readWithDefaultThreshold,
  type TranscriptParsePosition,
} from "./usageTranscriptReader.ts";

const readTranscriptRecords = (
  path: string,
  provider: keyof typeof TEST_FORMATS,
  position?: TranscriptParsePosition,
) =>
  readWithDefaultThreshold(path, TEST_FORMATS[provider], position, {
    streamingThresholdBytes: 256 * 1024,
  });

let dir: string;
beforeEach(async () => {
  dir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "usage-stream-"));
});
afterEach(async () => {
  await NodeFSP.rm(dir, { recursive: true, force: true });
});

const timestamp = "2026-08-01T10:00:00Z";
const content = '工具 output \\" usage token_count '.repeat(40_000);
const claude = (id = "m1", output = 99) => ({
  type: "assistant",
  timestamp,
  sessionId: "s1",
  requestId: `r-${id}`,
  costUSD: 0.25,
  message: {
    content: [{ type: "tool_use", input: { text: content } }],
    id,
    model: "claude-fable-5",
    usage: {
      input_tokens: 100,
      output_tokens: output,
      cache_read_input_tokens: 20,
      cache_creation_input_tokens: 5,
      speed: "fast",
    },
  },
});
const codex = [
  { type: "session_meta", timestamp, payload: { id: "s1", model_provider: "openai" } },
  { type: "turn_context", timestamp, payload: { model: "gpt-5.6-sol", turn_id: "initial-turn" } },
  {
    type: "event_msg",
    timestamp,
    payload: {
      type: "token_count",
      info: {
        last_token_usage: {
          input_tokens: 100,
          output_tokens: 99,
          cached_input_tokens: 20,
          cache_write_input_tokens: 5,
          reasoning_output_tokens: 10,
        },
      },
    },
  },
];
const grok = {
  timestamp: 1785578400,
  params: {
    sessionId: "s1",
    _meta: { agentTimestampMs: 1785578400123 },
    update: {
      sessionUpdate: "turn_completed",
      prompt_id: "p1",
      usage: {
        inputTokens: 100,
        outputTokens: 99,
        costUsdTicks: 2500000000,
        modelUsage: {
          "grok-4.5-build": {
            inputTokens: 100,
            outputTokens: 99,
            cachedReadTokens: 20,
            cacheCreationTokens: 5,
            reasoningTokens: 10,
          },
        },
      },
    },
  },
};

async function scan(
  lines: readonly unknown[],
  provider: keyof typeof TEST_FORMATS,
  name = "history",
) {
  const path = NodePath.join(dir, `${name}.jsonl`);
  await NodeFSP.writeFile(path, lines.map((line) => JSON.stringify(line)).join("\n") + "\n");
  const result = await readTranscriptRecords(path, provider);
  expect(result).not.toBeNull();
  return result!;
}

describe("large usage records", () => {
  it("carries Claude attribution through projected reads, resume and deduplicated aggregation", async () => {
    const handoff = "<t3code_context_handoff>private handoff</t3code_context_handoff>";
    const memory = "<t3code_project_memory>private memory</t3code_project_memory>";
    const prompt = `<t3code_auto_reasoning_call>\n${handoff}\n${memory}`;
    const first = await scan(
      [
        {
          type: "user",
          message: {
            content: [
              { type: "text", text: prompt },
              { type: "image", source: { data: content } },
            ],
          },
        },
      ],
      "claude",
      "attributed",
    );
    expect(first.records).toEqual([]);
    expect(JSON.stringify(first.position.state)).not.toContain("private");
    const sidechain = { ...claude("subagent"), isSidechain: true };
    await NodeFSP.appendFile(
      NodePath.join(dir, "attributed.jsonl"),
      [
        { ...claude("auto"), isSidechain: false },
        { ...claude("root"), isSidechain: false },
        sidechain,
        sidechain,
      ]
        .map((entry) => JSON.stringify(entry))
        .join("\n") + "\n",
    );
    const resumed = await readTranscriptRecords(
      NodePath.join(dir, "attributed.jsonl"),
      "claude",
      first.position,
    );
    expect(resumed?.resumed).toBe(true);
    expect(resumed?.records.map((record) => record.callKind)).toEqual([
      "auto-reasoning",
      "root",
      "subagent",
      "subagent",
    ]);
    expect(resumed?.records[0]?.diagnostics).toMatchObject({
      compactHandoffs: 1,
      totalHandoffChars: handoff.length,
      memoryInjectionChars: memory.length,
      autoRoutingChars: prompt.length,
    });
    const aggregator = new UsageAggregator({
      timeZone: "UTC",
      sinceDay: "2026-08-01",
      untilDay: "2026-08-01",
      rates: new Map(),
    });
    for (const record of resumed?.records ?? []) aggregator.add(record);
    const result = aggregator.finish();
    expect(result.duplicatesDropped).toBe(1);
    expect(result.buckets.map((bucket) => bucket.callKind)).toEqual([
      "auto-reasoning",
      "root",
      "subagent",
    ]);
    expect(result.buckets.map((bucket) => bucket.costUsd)).toEqual([0.25, 0.25, 0.25]);
    expect(result.buckets[0]?.diagnostics).toMatchObject({
      autoRoutingChars: prompt.length,
      memoryInjectionChars: memory.length,
    });
    expect(result.buckets[1]?.diagnostics).toBeUndefined();
    expect(JSON.stringify(result)).not.toContain("private");
  });

  it("keeps Codex context diagnostics and native call kinds alongside ultrafast token deltas", async () => {
    const prompt = "<t3code_auto_reasoning_call>private routing";
    const subagentResult = "private child result";
    const count = (input: number, output: number) => ({
      ...codex[2],
      timestamp: "2026-08-01T10:00:05Z",
      payload: {
        type: "token_count",
        info: {
          model_context_window: 128_000,
          last_token_usage: {
            input_tokens: input,
            output_tokens: output,
            cached_input_tokens: 20,
            cache_write_input_tokens: 5,
          },
        },
      },
    });
    const result = await scan(
      [
        {
          ...codex[0],
          payload: {
            id: "child",
            model_provider: "openai",
            forked_from_id: "parent",
            source: { subagent: {} },
            base_instructions: "private instructions",
          },
        },
        codex[1],
        {
          type: "response_item",
          padding: content,
          payload: {
            type: "message",
            role: "user",
            content: [{ type: "input_text", text: prompt }],
          },
        },
        {
          type: "response_item",
          payload: { type: "function_call", name: "spawn_agent", call_id: "child-call" },
        },
        {
          type: "response_item",
          payload: { type: "function_call_output", call_id: "child-call", output: subagentResult },
        },
        { type: "event_msg", payload: { type: "context_compacted" } },
        {
          type: "event_msg",
          payload: {
            type: "thread_settings_applied",
            thread_settings: { service_tier: "ultrafast" },
          },
        },
        count(100, 99),
        count(100, 99),
        count(200, 101),
      ],
      "codex",
      "attributed-codex",
    );
    expect(
      result.records.map((record) => [record.callKind, record.speed, record.totals.outputTokens]),
    ).toEqual([
      ["auto-reasoning", "ultrafast", 99],
      ["subagent", "ultrafast", 101],
    ]);
    expect(result.records[0]?.diagnostics).toMatchObject({
      nativeForks: 1,
      compactionEvents: 1,
      maxContextTokens: 128_000,
      instructionChars: "private instructions".length,
      subagentResultChars: subagentResult.length,
      autoRoutingChars: prompt.length,
    });
    const aggregator = new UsageAggregator({
      timeZone: "UTC",
      sinceDay: "2026-08-01",
      untilDay: "2026-08-01",
      rates: new Map(),
    });
    for (const record of result.records) aggregator.add(record);
    expect(aggregator.finish().buckets.map((bucket) => bucket.callKind)).toEqual([
      "auto-reasoning",
      "subagent",
    ]);
    expect(JSON.stringify(result.records)).not.toContain("private");
    expect(JSON.stringify(result.position.state)).not.toContain("private");
  });

  it("keeps Pi model, cost, and fork identity after large assistant content", async () => {
    const entry = {
      type: "message",
      id: "a123abcd",
      timestamp,
      message: {
        role: "assistant",
        provider: "anthropic",
        model: "requested",
        responseModel: "actual",
        content: [{ type: "text", text: content }],
        usage: {
          input: 100,
          output: 99,
          cacheRead: 20,
          cacheWrite: 5,
          reasoning: 10,
          cost: { total: 0.25 },
        },
      },
    };
    const result = await scan([{ type: "session", id: "pi-session" }, entry], "pi");
    expect(result.records).toEqual([
      {
        provider: "pi",
        model: "anthropic/actual",
        rateModel: "actual",
        sessionId: "pi-session",
        timestampMs: Date.parse(timestamp),
        totals: {
          uncachedInputTokens: 100,
          outputTokens: 99,
          cachedInputTokens: 20,
          cacheCreationTokens: 5,
          reasoningTokens: 10,
        },
        reportedCostUsd: 0.25,
        speed: "standard",
        dedupeKey: JSON.stringify(["pi", entry.id, timestamp, "anthropic/actual"]),
      },
    ]);
  });

  it("keeps usage after large Claude tool input, including fast-mode cost and dedupe metadata", async () => {
    const result = await scan([claude()], "claude");
    expect(result.records).toEqual([
      {
        provider: "claude",
        callKind: "unknown",
        timestampMs: Date.parse(timestamp),
        sessionId: "s1",
        model: "claude-fable-5",
        totals: {
          uncachedInputTokens: 100,
          outputTokens: 99,
          cachedInputTokens: 20,
          cacheCreationTokens: 5,
          reasoningTokens: 0,
        },
        reportedCostUsd: 0.25,
        speed: "fast",
        dedupeKey: "m1:r-m1",
      },
    ]);
  });

  it.each(["codex", "grok"] as const)(
    "matches ordinary %s records with large irrelevant fields in either order",
    async (provider) => {
      const small =
        provider === "codex"
          ? codex
          : provider === "grok"
            ? [grok]
            : [{ ...claude(), message: { ...claude().message, content: [] } }];
      const expected = await scan(small, provider, "small");
      for (const first of [true, false]) {
        const large = small.map((record) =>
          first ? { padding: content, ...record } : { ...record, padding: content },
        );
        const actual = await scan(large, provider);
        expect(actual.records).toEqual(expected.records);
        expect(actual.position.state).toEqual(expected.position.state);
      }
    },
  );

  it("does not count usage-looking text or nested objects inside tool output", async () => {
    const result = await scan(
      [
        { type: "user", padding: content, toolOutput: claude() },
        { padding: content, message: { content: JSON.stringify(claude()) } },
        { type: "assistant", timestamp, message: { model: "claude-fable-5", content: [claude()] } },
      ],
      "claude",
    );
    expect(result.records).toEqual([]);
  });
});
