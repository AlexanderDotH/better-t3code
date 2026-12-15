import {
  MessageId,
  NodeId,
  ProviderDriverKind,
  ProviderThreadId,
  ProviderTurnId,
  RunAttemptId,
  RunId,
  RuntimeRequestId,
  ProviderSessionId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts";
import type { ProviderAdapterV2Event } from "@t3tools/provider-core/server/ProviderAdapter";
import * as DateTime from "effect/DateTime";
import { expect, it } from "vite-plus/test";
import { makeResponseMetricsTracker } from "./responseMetrics.ts";

it.each(["assistant_message", "reasoning"] as const)(
  "publishes first-token latency once for streamed %s and retains it through usage updates",
  (type) => {
    const tracker = makeResponseMetricsTracker();
    const track = (event: ProviderAdapterV2Event) =>
      tracker(event, Date.parse("2026-11-09T12:00:01Z"));
    const startedAt = DateTime.makeUnsafe("2026-11-09T12:00:00Z");
    const driver = ProviderDriverKind.make("claudeCode");
    const providerTurn = {
      id: ProviderTurnId.make("turn"),
      providerThreadId: ProviderThreadId.make("provider-thread"),
      nodeId: NodeId.make("root"),
      runAttemptId: RunAttemptId.make("attempt"),
      nativeTurnRef: null,
      ordinal: 1,
      status: "running" as const,
      startedAt,
      completedAt: null,
      tokenUsage: {
        usedTokens: 1814,
        updatedAt: DateTime.formatIso(startedAt),
      },
    };
    track({ type: "provider_turn.updated", driver, providerTurn });
    const item: Extract<ProviderAdapterV2Event, { type: "turn_item.updated" }> = {
      type: "turn_item.updated",
      driver,
      turnItem: {
        id: TurnItemId.make("reply"),
        threadId: ThreadId.make("thread"),
        runId: RunId.make("run"),
        // Adapters give each item its own node, apart from the turn's root node.
        nodeId: NodeId.make("reply-node"),
        providerThreadId: providerTurn.providerThreadId,
        providerTurnId: providerTurn.id,
        nativeItemRef: null,
        parentItemId: null,
        ordinal: 1,
        status: "running",
        title: null,
        startedAt,
        completedAt: null,
        updatedAt: DateTime.makeUnsafe("2026-11-09T12:00:00.250Z"),
        type,
        messageId: MessageId.make("message"),
        text: "",
        streaming: true,
      },
    };
    expect(track(item)).toEqual([item]);
    const text = { ...item, turnItem: { ...item.turnItem, text: "First token" } };
    const first = track(text);
    expect(first).toHaveLength(2);
    expect(first[0]).toMatchObject({
      type: "provider_turn.updated",
      providerTurn: {
        responseMetrics: {
          timeToFirstTokenMs: 250,
          generationDurationMs: 250,
          estimatedOutputTokens: 3,
        },
      },
    });
    expect(first[0]).not.toHaveProperty("providerTurn.tokenUsage");
    expect(
      track({
        ...text,
        turnItem: { ...text.turnItem, updatedAt: DateTime.add(startedAt, { seconds: 1 }) },
      }),
    ).toEqual([
      {
        ...text,
        turnItem: { ...text.turnItem, updatedAt: DateTime.add(startedAt, { seconds: 1 }) },
      },
    ]);
    expect(track({ type: "provider_turn.updated", driver, providerTurn })[0]).toMatchObject({
      providerTurn: {
        tokenUsage: providerTurn.tokenUsage,
        responseMetrics: { timeToFirstTokenMs: 250 },
      },
    });
    expect(
      track({
        type: "provider_turn.updated",
        driver,
        providerTurn: {
          ...providerTurn,
          status: "completed",
          completedAt: DateTime.add(startedAt, { seconds: 2 }),
          responseMetrics: { timeToFirstTokenMs: 200, responseDurationMs: 2000 },
        },
      })[0],
    ).toMatchObject({
      providerTurn: { responseMetrics: { timeToFirstTokenMs: 200, responseDurationMs: 2000 } },
    });
  },
);

it("measures generation without tool runs and approval waits and estimates every streamed call", () => {
  const track = makeResponseMetricsTracker();
  const startedAt = DateTime.makeUnsafe("2026-11-09T12:00:00Z");
  const at = (seconds: number) => DateTime.add(startedAt, { seconds });
  const ms = (seconds: number) => DateTime.toEpochMillis(at(seconds));
  const driver = ProviderDriverKind.make("codex");
  const providerTurn = {
    id: ProviderTurnId.make("turn"),
    providerThreadId: ProviderThreadId.make("provider-thread"),
    nodeId: NodeId.make("root"),
    runAttemptId: RunAttemptId.make("attempt"),
    nativeTurnRef: null,
    ordinal: 1,
    status: "running" as const,
    startedAt,
    completedAt: null,
  };
  const base = {
    threadId: ThreadId.make("thread"),
    runId: RunId.make("run"),
    nodeId: NodeId.make("item-node"),
    providerThreadId: providerTurn.providerThreadId,
    providerTurnId: providerTurn.id,
    nativeItemRef: null,
    parentItemId: null,
    ordinal: 1,
    title: null,
  };
  const item = (
    turnItem: Extract<ProviderAdapterV2Event, { type: "turn_item.updated" }>["turnItem"],
  ) => ({ type: "turn_item.updated", driver, turnItem }) as const;
  const metricsAt = (seconds: number, turn: typeof providerTurn | object = providerTurn) =>
    track(
      { type: "provider_turn.updated", driver, providerTurn: { ...providerTurn, ...turn } },
      ms(seconds),
    )[0];

  track({ type: "provider_turn.updated", driver, providerTurn }, ms(0));
  const reasoning = item({
    ...base,
    id: TurnItemId.make("reasoning"),
    type: "reasoning",
    status: "completed",
    startedAt: at(1),
    completedAt: at(1),
    updatedAt: at(1),
    text: "x".repeat(400),
    streaming: false,
  });
  track(reasoning, ms(1));
  const command = {
    ...base,
    id: TurnItemId.make("command"),
    type: "command_execution" as const,
    status: "running" as const,
    startedAt: at(2),
    completedAt: null,
    updatedAt: at(2),
    input: "x".repeat(40),
  };
  track(item(command), ms(2));
  track(item({ ...command, status: "completed", completedAt: at(7), updatedAt: at(7) }), ms(7));
  const request = {
    id: RuntimeRequestId.make("approval"),
    nodeId: providerTurn.nodeId,
    providerTurnId: providerTurn.id,
    nativeRequestRef: null,
    kind: "command" as const,
    status: "pending" as const,
    responseCapability: { type: "live" as const, providerSessionId: ProviderSessionId.make("s") },
    createdAt: at(8),
    resolvedAt: null,
  };
  track({ type: "runtime_request.updated", driver, runtimeRequest: request }, ms(8));
  expect(metricsAt(9)).toMatchObject({
    providerTurn: { responseMetrics: { generationDurationMs: 3000 } },
  });
  track(
    {
      type: "runtime_request.updated",
      driver,
      runtimeRequest: { ...request, status: "resolved", resolvedAt: at(10) },
    },
    ms(10),
  );
  // A tool the model keeps writing past runs in the background, so that output ends its wait.
  const background = {
    ...base,
    id: TurnItemId.make("background"),
    type: "dynamic_tool" as const,
    toolName: "monitor",
    status: "running" as const,
    startedAt: at(11),
    completedAt: null,
    updatedAt: at(11),
    input: { cmd: "sleep" },
  };
  track(item(background), ms(11));
  track(
    item({
      ...base,
      id: TurnItemId.make("reply"),
      type: "assistant_message",
      messageId: MessageId.make("reply"),
      status: "completed",
      startedAt: at(12),
      completedAt: at(12),
      updatedAt: at(12),
      text: "x".repeat(200),
      streaming: false,
    }),
    ms(12),
  );
  track(reasoning, ms(13));
  expect(
    metricsAt(15, {
      status: "completed",
      completedAt: at(15),
      // The adapter timed the first reply text; the reasoning arrived earlier.
      responseMetrics: { responseDurationMs: 15_000, timeToFirstTokenMs: 12_000 },
    }),
  ).toMatchObject({
    providerTurn: {
      responseMetrics: {
        responseDurationMs: 15_000,
        timeToFirstTokenMs: 1000,
        generationDurationMs: 7000,
        estimatedOutputTokens: Math.ceil((400 + 40 + '{"cmd":"sleep"}'.length + 200) / 4),
      },
    },
  });
  track(
    item({ ...background, status: "completed", completedAt: at(20), updatedAt: at(20) }),
    ms(20),
  );
  expect(metricsAt(21, { status: "completed", completedAt: at(15) })).toMatchObject({
    providerTurn: { responseMetrics: { generationDurationMs: 7000 } },
  });
});
