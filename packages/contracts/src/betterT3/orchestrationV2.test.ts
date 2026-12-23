import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "@effect/vitest";

import {
  OrchestrationV2Command,
  OrchestrationV2DomainEventJson,
  OrchestrationV2RunJson,
  OrchestrationV2Subagent,
  OrchestrationV2SubagentJson,
} from "../orchestrationV2.ts";

const decodeRunJson = Schema.decodeSync(OrchestrationV2RunJson);
const decodeOrchestrationV2Subagent = Schema.decodeUnknownSync(OrchestrationV2Subagent);
const encodeOrchestrationV2SubagentJson = Schema.encodeSync(OrchestrationV2SubagentJson);
const encodeRunJson = Schema.encodeSync(OrchestrationV2RunJson);

const now = DateTime.makeUnsafe("2026-04-20T00:00:00.000Z");

describe("orchestration V2 contracts", () => {
  it("replays legacy Deep Plan events without restoring the old worker authority", () => {
    const codec = Schema.toCodecJson(OrchestrationV2DomainEventJson);
    const decodeEvent = Schema.decodeUnknownSync(codec);
    const encodeEvent = Schema.encodeSync(codec);
    const at = DateTime.formatIso(now);
    const modelSelection = { instanceId: "codex", model: "gpt-5.4" };
    const legacyExecution = {
      runId: "run-1",
      runThreadId: "thread-1",
      approvedPlanVersion: 1,
      phase: "validation",
      sourceAnalysis: { workerThreadId: "worker-1", sourceIds: ["source-1"] },
      modelSelection,
      readOnly: true,
    };
    const legacyRun = {
      id: "run-1",
      threadId: "thread-1",
      phase: "paused",
      revision: 1,
      plan: null,
      approval: null,
      approvalKey: null,
      sources: [],
      sourceCoverage: [],
      stepStates: [],
      finalValidation: {
        status: "pending",
        evidence: [],
        updatedAt: null,
        attempt: 0,
        requestId: null,
        turnId: null,
      },
      procedureAdjustments: [],
      operations: [],
      createdAt: at,
      updatedAt: at,
      pauseReason: "Paused",
    };
    const event = {
      id: "event-1",
      type: "thread.deep-plan-updated",
      threadId: "thread-1",
      occurredAt: at,
      payload: {
        id: "thread-1",
        projectId: "project-1",
        title: "Deep Planning",
        providerInstanceId: "codex",
        modelSelection,
        runtimeMode: "full-access",
        interactionMode: "plan",
        branch: null,
        worktreePath: null,
        activeProviderThreadId: null,
        lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: "thread-1" },
        forkedFrom: null,
        createdBy: "user",
        creationSource: "web",
        createdAt: at,
        updatedAt: at,
        archivedAt: null,
        deletedAt: null,
        deepPlan: legacyRun,
        deepPlanExecution: legacyExecution,
      },
    };
    const decoded = decodeEvent(event);
    expect(decoded).toMatchObject({
      payload: {
        deepPlan: {
          schemaVersion: 1,
          kind: "legacy",
          id: "run-1",
          threadId: "thread-1",
          goal: null,
          updatedAt: at,
        },
      },
    });
    expect(decoded).not.toMatchObject({ payload: { deepPlanExecution: legacyExecution } });
    expect(decodeEvent(encodeEvent(decoded))).toEqual(decoded);

    const inProgress = { ...legacyExecution, phase: "planning" };
    expect(
      decodeEvent({ ...event, payload: { ...event.payload, deepPlanExecution: inProgress } }),
    ).toMatchObject({ payload: { deepPlanExecution: undefined } });

    const malformedV2 = { ...legacyRun, schemaVersion: 2 };
    expect(() =>
      decodeEvent({ ...event, payload: { ...event.payload, deepPlan: malformedV2 } }),
    ).toThrow();

    const { sourceAnalysis: _sourceAnalysis, ...execution } = legacyExecution;
    const review = {
      ...execution,
      phase: "review",
      review: { target: { kind: "step", stepId: "step-1" }, round: 1 },
    };
    const reviewEvent = { ...event, payload: { ...event.payload, deepPlanExecution: review } };
    expect(encodeEvent(decodeEvent(reviewEvent))).toMatchObject({
      payload: { deepPlanExecution: review },
    });

    const command = {
      type: "delegated_task.request",
      createdBy: "agent",
      creationSource: "server",
      commandId: "command-1",
      parentThreadId: "thread-1",
      parentRunId: "run-1",
      parentNodeId: "node-1",
      task: "Inspect the settings",
      modelSelection,
      runtimeMode: "approval-required",
      interactionMode: "default",
    };
    const decodeCommand = Schema.decodeUnknownSync(OrchestrationV2Command);
    for (const deepPlanExecution of [review, legacyExecution, inProgress]) {
      expect(decodeCommand({ ...command, deepPlanExecution })).toEqual(command);
    }
  });

  it("preserves the chosen reasoning effort and router usage in stored run JSON", () => {
    const selection = {
      instanceId: "codex",
      model: "gpt-6-astra",
      options: [{ id: "reasoningEffort", value: "high" }],
    };
    const autoReasoning = {
      routerModel: { instanceId: "codex", model: "gpt-6-luna" },
      effort: "high",
      durationMs: 12.5,
      fallback: false,
      usage: { inputTokens: 100, outputTokens: 10, totalTokens: 110, costUsd: 0.01 },
    };
    const decoded = decodeRunJson({
      id: "run-1",
      threadId: "thread-1",
      ordinal: 1,
      providerInstanceId: "codex",
      modelSelection: { ...selection, options: [{ id: "t3AutoReasoning", value: true }] },
      resolvedModelSelection: selection,
      autoReasoning,
      additionalContext: "Quoted reply and bounded main conversation",
      providerThreadId: null,
      userMessageId: "message-1",
      rootNodeId: null,
      activeAttemptId: null,
      status: "completed",
      requestedAt: DateTime.formatIso(now),
      startedAt: null,
      completedAt: null,
      checkpointId: null,
      contextHandoffId: null,
    });
    expect(encodeRunJson(decoded)).toMatchObject({
      resolvedModelSelection: selection,
      autoReasoning,
      additionalContext: "Quoted reply and bounded main conversation",
    });
    expect(() =>
      decodeRunJson({
        ...encodeRunJson(decoded),
        additionalContext: "x".repeat(128_001),
      }),
    ).toThrow();
    expect(decoded.modelSelection.options).toEqual([{ id: "t3AutoReasoning", value: true }]);
  });

  it.each(["  indented prompt\n", "\n \t\n"])(
    "preserves workflow prompt and result %j in stored and wire JSON",
    (preview) => {
      const subagent = {
        ...decodeOrchestrationV2Subagent({
          id: "workflow-coordinator",
          threadId: "thread-1",
          runId: "run-1",
          parentNodeId: "node-root-1",
          origin: "provider_native",
          createdBy: "agent",
          driver: "claudeAgent",
          providerInstanceId: "claudeAgent",
          providerThreadId: null,
          childThreadId: null,
          nativeTaskRef: null,
          usage: {
            totalTokens: 123,
            inputTokens: 100,
            outputTokens: 23,
            toolUses: 2,
            durationMs: 456,
          },
          prompt: "Run workflow",
          title: null,
          model: null,
          status: "running",
          result: null,
          startedAt: now,
          completedAt: null,
          updatedAt: now,
        }),
        workflow: {
          phases: [],
          agents: [
            {
              index: 1,
              label: "Member",
              state: "completed" as const,
              model: "claude-opus-5[1m]",
              effort: "xhigh",
              speed: "standard",
              prompt: preview,
              result: preview,
            },
          ],
        },
      };
      const { workflow, ...coordinator } = subagent;
      const incoming = { ...encodeOrchestrationV2SubagentJson(coordinator), workflow };
      for (const codec of [
        OrchestrationV2SubagentJson,
        Schema.toCodecJson(OrchestrationV2Subagent),
      ]) {
        const encode = Schema.encodeSync(codec);
        const decode = Schema.decodeUnknownSync(codec);
        const json: unknown = JSON.parse(JSON.stringify(encode(subagent)));
        expect(json).toMatchObject({
          usage: {
            totalTokens: 123,
            inputTokens: 100,
            outputTokens: 23,
            toolUses: 2,
            durationMs: 456,
          },
          workflow: { agents: [{ prompt: preview, result: preview }] },
        });
        expect(decode(json).workflow?.agents[0]).toMatchObject({
          prompt: preview,
          result: preview,
          model: "claude-opus-5[1m]",
          effort: "xhigh",
          speed: "standard",
        });
        expect(decode(incoming).workflow?.agents[0]).toMatchObject({
          prompt: preview,
          result: preview,
          model: "claude-opus-5[1m]",
          effort: "xhigh",
          speed: "standard",
        });
      }
    },
  );
});
