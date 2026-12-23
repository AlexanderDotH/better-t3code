import { CommandId, NonNegativeInt, OrchestratorMcpFailure } from "@t3tools/contracts";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../mcp/McpToolAccess.ts";
import { dispatchFailure } from "../mcp/threadAccess.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";

const EnterPlanModeTool = Tool.make("t3_enter_plan_mode", {
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagement.ThreadManagementService,
    SecureRandom.SecureRandom,
  ],
  description:
    "Switch this thread from Build to Plan Mode and queue a planning turn. Briefly explain the switch to the user before calling. On success, end this turn so planning can start. Available only when the user enabled Plan Mode for this Build turn.",
  parameters: Schema.Struct({}),
  success: Schema.Struct({
    sequence: NonNegativeInt,
    interactionMode: Schema.Literal("plan"),
  }),
})
  .annotate(Tool.Title, "Enter Plan Mode")
  .annotate(Tool.Idempotent, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hasPlanModeCaller);

export const PlanModeToolkit = Toolkit.make(EnterPlanModeTool);

const enterPlanMode = McpToolAccess.actsAsCaller(() =>
  Effect.gen(function* () {
    const invocation = yield* McpInvocationContext.McpInvocationContext;
    const { thread } = invocation;
    if (
      !invocation.capabilities.has("orchestration") ||
      invocation.messageReply !== undefined ||
      thread?.interactionMode !== "default" ||
      thread.subagent === true ||
      thread.planModeEntry === undefined
    ) {
      return yield* new OrchestratorMcpFailure({
        code: "capability_denied",
        message: "This turn cannot enter Plan Mode. Continue within the current mode.",
      });
    }
    const threads = yield* ThreadManagement.ThreadManagementService;
    const { runId, attemptId } = thread.planModeEntry;
    const { sequence } = yield* threads
      .dispatch({
        type: "thread.plan-mode.enter",
        commandId: CommandId.make(`command:mcp:enter-plan-mode:${attemptId}`),
        threadId: thread.threadId,
        providerInstanceId: thread.providerInstanceId,
        runId,
        attemptId,
      })
      .pipe(Effect.mapError(dispatchFailure));
    return { sequence, interactionMode: "plan" as const };
  }),
);

export const layer = McpToolAccess.toLayer(PlanModeToolkit, { t3_enter_plan_mode: enterPlanMode });
