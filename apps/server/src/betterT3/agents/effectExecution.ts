import type { OrchestrationV2ConversationMessage, OrchestrationV2Run } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import type { OrchestrationEffectV2 } from "../../orchestration-v2/EffectOutbox.ts";
import * as ThreadManagementService from "../../orchestration-v2/ThreadManagementService.ts";
import * as ProjectAgentMessageDelivery from "../../projectAgent/ProjectAgentMessageDelivery.ts";
import { stopExpiredGeneralSubagent } from "../../subagents/DelegatedWorkerGuards.ts";
import type { BETTER_T3_EFFECT_REQUESTS } from "./effects.ts";

type BetterT3EffectRequest = (typeof BETTER_T3_EFFECT_REQUESTS)[number]["Type"];

export type BetterT3EffectServices = ProjectAgentMessageDelivery.ProjectAgentMessageDelivery;

export function isBetterT3Effect(
  request: OrchestrationEffectV2["request"],
): request is BetterT3EffectRequest {
  return (
    request.type === "project-agent.message.deliver" || request.type === "general-subagent.deadline"
  );
}

export const makeBetterT3Effects = Effect.gen(function* () {
  const projectAgentMessages = yield* ProjectAgentMessageDelivery.ProjectAgentMessageDelivery;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  return {
    execute: <E>(
      threadId: OrchestrationEffectV2["threadId"],
      request: BetterT3EffectRequest,
      mapError: (cause: unknown) => E,
    ): Effect.Effect<void, E> =>
      request.type === "project-agent.message.deliver"
        ? projectAgentMessages.execute({ threadId, request }).pipe(Effect.mapError(mapError))
        : stopExpiredGeneralSubagent({
            threadId,
            parentThreadId: request.parentThreadId,
            taskId: request.taskId,
          }).pipe(
            Effect.provideService(ThreadManagementService.ThreadManagementService, threads),
            Effect.mapError(mapError),
          ),
  };
});

/** What the follow-up of an unread steer keeps from the message and its run. */
export const betterT3SteerFollowUp = (
  message: OrchestrationV2ConversationMessage,
  run: OrchestrationV2Run,
) => ({
  ...(run.interactionMode === undefined ? {} : { interactionMode: run.interactionMode }),
  ...(run.interactionMode === "plan" ? { deepPlanning: run.deepPlanRunId !== undefined } : {}),
  ...(message.voiceMode === true ? { voiceMode: true as const } : {}),
});
