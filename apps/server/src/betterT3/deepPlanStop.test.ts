import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { DeepPlanError, EnvironmentId, RunId, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { DeepPlanWorkflow } from "../deepPlanning/DeepPlanWorkflow.ts";
import type { McpInvocationScope } from "../mcp/McpInvocationContext.ts";
import { idleThreadProjection, liveThreadShell } from "../mcp/McpToolAccess.testkit.ts";
import * as OrchestratorMcpService from "../mcp/OrchestratorMcpService.ts";
import * as ProviderAdapterRegistry from "../orchestration-v2/ProviderAdapterRegistry.ts";
import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as RemoteDelegation from "../peer/RemoteDelegation.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ScheduledTaskService from "../scheduledTasks/ScheduledTaskService.ts";
import * as SecretRequests from "../secrets/SecretRequests.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";

const threadId = ThreadId.make("thread:deep-plan-stop");
const runId = RunId.make("run:deep-plan-stop");
const client: McpInvocationScope = {
  environmentId: EnvironmentId.make("environment:deep-plan-stop"),
  requestNamespace: "client:deep-plan-stop",
  thread: undefined,
  client: { sessionId: "deep-plan-stop", label: "Laptop", access: "full-access" },
  capabilities: new Set(["orchestration"]),
  issuedAt: 1,
};

describe("OrchestratorMcpService thread stop", () => {
  it.effect.each([
    { name: "a turn whose Deep Plan is running", pauseFails: false },
    { name: "a turn whose Deep Plan cannot be paused", pauseFails: true },
  ])("t3_thread_interrupt stop reports the run it interrupted on $name", ({ pauseFails }) =>
    Effect.gen(function* () {
      const steps: string[] = [];
      const layerTest = OrchestratorMcpService.layer.pipe(
        Layer.provide(
          Layer.mergeAll(
            NodeServices.layer,
            NodeCrypto.layer,
            ServerSettings.layerTest(),
            Layer.mock(ThreadManagementService.ThreadManagementService)({
              getThreadShell: (id) => Effect.succeed(liveThreadShell(id)),
              getProjectThreadRecords: ({ threadId: id }) =>
                Effect.succeed(idleThreadProjection(liveThreadShell(id))),
              dispatch: (command) =>
                Effect.sync(() => {
                  steps.push(command.type);
                  const event = { type: "run.updated", runId, payload: { status: "interrupted" } };
                  return { storedEvents: [{ event }] } as never;
                }),
              stopDelegatedTasks: () => Effect.void,
            }),
            Layer.mock(ThreadLaunchService.ThreadLaunchService)({}),
            Layer.mock(GitVcsDriver.GitVcsDriver)({}),
            Layer.mock(ProviderRegistry.ProviderRegistry)({ getProviders: Effect.succeed([]) }),
            Layer.mock(ProviderAdapterRegistry.ProviderAdapterRegistryV2)({
              list: () => Effect.succeed([]),
            }),
            Layer.mock(ProjectService.ProjectService)({ getById: () => Effect.succeedNone }),
            Layer.mock(SecretRequests.SecretRequests)({}),
            Layer.mock(RemoteDelegation.RemoteDelegation)({}),
            Layer.mock(ScheduledTaskService.ScheduledTaskService)({}),
          ),
        ),
        Layer.merge(
          Layer.mock(DeepPlanWorkflow)({
            pauseForStop: (ownerThreadId) =>
              Effect.suspend(() => {
                steps.push(`pause ${ownerThreadId}`);
                return pauseFails
                  ? Effect.fail(
                      new DeepPlanError({
                        code: "run-not-found",
                        message: "The Deep Plan owner was archived.",
                      }),
                    )
                  : Effect.void;
              }),
          }),
        ),
      );

      const stopped = yield* OrchestratorMcpService.OrchestratorMcpService.use((service) =>
        service.interruptThread(client, {
          threadId,
          stop: true,
          clientRequestId: "stop",
          reason: "Make room",
        }),
      ).pipe(Effect.provide(layerTest));

      assert.deepEqual(steps, [`pause ${threadId}`, "thread.stop"]);
      assert.deepEqual(stopped, { threadId, runId, status: "interrupt_requested" });
    }),
  );
});
