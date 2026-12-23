import * as DateTime from "effect/DateTime";
import {
  MessageId,
  NodeId,
  type OrchestrationV2RunStatus,
  ProviderDriverKind,
  ProviderInstanceId,
  ProviderSessionId,
  ProviderThreadId,
  ProviderTurnId,
  RunId,
} from "@t3tools/contracts";
import { enableAutoReasoning } from "@t3tools/shared/model";
import { describe, expect, it } from "vite-plus/test";

import { v2Projection } from "../state/orchestrationV2TestFixtures.ts";
import {
  deriveLatestThreadRun,
  deriveReportedModelSelection,
  deriveRoutedModel,
  deriveThreadActivityRun,
} from "../state/threadExecution.ts";

const now = DateTime.makeUnsafe("2026-07-28T10:00:00.000Z");

function run(id: string, ordinal: number, status: OrchestrationV2RunStatus) {
  return {
    id: RunId.make(id),
    threadId: v2Projection.thread.id,
    ordinal,
    providerInstanceId: v2Projection.thread.providerInstanceId,
    modelSelection: v2Projection.thread.modelSelection,
    providerThreadId: null,
    userMessageId: MessageId.make(`message-${id}`),
    rootNodeId: null,
    activeAttemptId: null,
    status,
    requestedAt: now,
    startedAt: status === "queued" ? null : now,
    completedAt: null,
    checkpointId: null,
    contextHandoffId: null,
  };
}

describe("provider-reported model selection", () => {
  const selected = v2Projection.thread.modelSelection;
  const reported = { ...selected, options: [{ id: "reasoningEffort", value: "default" }] };
  const providerThread = {
    id: ProviderThreadId.make("active"),
    driver: ProviderDriverKind.make("codex"),
    providerInstanceId: selected.instanceId,
    providerSessionId: ProviderSessionId.make("session"),
    appThreadId: v2Projection.thread.id,
    ownerNodeId: null,
    nativeThreadRef: null,
    nativeConversationHeadRef: null,
    status: "idle" as const,
    firstRunOrdinal: null,
    lastRunOrdinal: null,
    handoffIds: [],
    forkedFrom: null,
    createdAt: now,
    updatedAt: now,
    nativeMetadata: { modelSelection: reported },
  };
  const projection = {
    ...v2Projection,
    thread: { ...v2Projection.thread, activeProviderThreadId: providerThread.id },
    providerThreads: [providerThread],
  };

  it("reads only the active provider thread's reported selection", () => {
    expect(deriveReportedModelSelection(projection)).toBe(reported);
    expect(
      deriveReportedModelSelection({
        ...projection,
        thread: { ...projection.thread, activeProviderThreadId: null },
      }),
    ).toBeNull();
    expect(
      deriveReportedModelSelection({
        ...projection,
        providerThreads: [
          { ...providerThread, providerInstanceId: ProviderInstanceId.make("other") },
        ],
      }),
    ).toBeNull();
  });

  it("names the model a router answered with only for a provider's router models", () => {
    const turn = (ordinal: number, model?: string) => ({
      id: ProviderTurnId.make(`turn-${ordinal}`),
      providerThreadId: providerThread.id,
      nodeId: NodeId.make(`node-${ordinal}`),
      runAttemptId: null,
      nativeTurnRef: null,
      ordinal,
      status: "completed" as const,
      startedAt: now,
      completedAt: now,
      ...(model === undefined ? {} : { model }),
    });
    const routed = {
      ...projection,
      thread: { ...projection.thread, modelSelection: { ...selected, model: "auto" } },
      providerThreads: [{ ...providerThread, driver: ProviderDriverKind.make("fireworks") }],
      providerTurns: [turn(1, "glm-5p3"), turn(2, "glm-5p3-flash"), turn(3)],
    };
    expect(deriveRoutedModel(routed)).toEqual({
      instanceId: selected.instanceId,
      model: "auto",
      routedModel: "glm-5p3-flash",
    });
    expect(deriveRoutedModel({ ...routed, providerThreads: [providerThread] })).toBeNull();
    expect(deriveRoutedModel({ ...routed, providerTurns: [turn(1)] })).toBeNull();
  });

  it("uses the matching Auto run's saved effort and diagnostic while keeping pending or different runs separate", () => {
    const autoSelection = enableAutoReasoning(selected);
    const resolvedModelSelection = {
      ...selected,
      options: [{ id: "reasoningEffort", value: "high" }],
    };
    const diagnostic = {
      effort: "high",
      durationMs: 125,
      fallback: false,
      routerModel: { instanceId: "router", model: "small" },
      usage: { inputTokens: 40, outputTokens: 5, totalTokens: 45 },
    };
    const routedRun = {
      ...run("routed", 1, "running"),
      modelSelection: autoSelection,
      resolvedModelSelection,
      autoReasoning: diagnostic,
    };
    const routed = {
      ...projection,
      thread: { ...projection.thread, modelSelection: autoSelection },
      runs: [routedRun],
    };
    expect(deriveReportedModelSelection(routed)).toBe(resolvedModelSelection);
    expect(deriveLatestThreadRun(routed)).toMatchObject({
      resolvedModelSelection,
      autoReasoning: diagnostic,
    });
    expect(deriveThreadActivityRun(routed)).toMatchObject({
      resolvedModelSelection,
      autoReasoning: diagnostic,
    });
    const {
      resolvedModelSelection: _resolved,
      autoReasoning: _diagnostic,
      ...pendingRun
    } = routedRun;
    expect(deriveReportedModelSelection({ ...routed, runs: [pendingRun] })).toBeNull();
    expect(
      deriveReportedModelSelection({
        ...routed,
        thread: { ...routed.thread, modelSelection: selected },
      }),
    ).toBe(reported);
    expect(
      deriveReportedModelSelection({
        ...routed,
        runs: [{ ...routedRun, modelSelection: { ...autoSelection, model: "different" } }],
      }),
    ).toBe(reported);
  });
});
