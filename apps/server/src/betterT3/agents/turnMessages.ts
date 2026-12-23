import {
  type OrchestrationV2AppThread,
  type OrchestrationV2ConversationMessage,
  type OrchestrationV2Run,
  type ThreadId,
  resolveBetterT3FeatureFlag,
} from "@t3tools/contracts";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import type { ProjectionStoreV2Shape } from "../../orchestration-v2/ProjectionStore.ts";
import {
  applyAgentEnhancementsToProviderInput,
  markSpokenFollowUp,
  type T3ToolReach,
} from "../../provider/enhancements/AgentPromptPolicy.ts";
import * as VoiceModelRanking from "../../provider/modelRanking/VoiceModelRanking.ts";
import type * as ServerSettings from "../../serverSettings.ts";
import type { BetterT3SessionRuntime, BetterT3TurnInput } from "./adapterTypes.ts";

type SteerInput = Parameters<BetterT3SessionRuntime["steerTurn"]>[0];
type ToolSession = Pick<BetterT3SessionRuntime, "driver"> &
  Partial<Pick<BetterT3SessionRuntime, "providerSession">>;

// Runtimes built by hand in tests carry no provider session.
const toolReach = (session: ToolSession): { readonly toolReach?: T3ToolReach } =>
  session.providerSession?.capabilities?.tools?.supportsMcpTools !== true
    ? {}
    : // Claude Code defers every MCP tool behind its own ToolSearch.
      { toolReach: session.driver === "claudeAgent" ? "claude-tool-search" : "t3-mcp" };

const hasNoPolicy = (text: string) => text.trim() === "" || text.trimStart().startsWith("/");

// Runtimes built by hand in tests have no ranking; a spoken message then gets no table.
const readVoiceRanking = Effect.map(
  Effect.serviceOption(VoiceModelRanking.VoiceModelRanking),
  (ranking) => (Option.isNone(ranking) ? Effect.succeed(null) : ranking.value.get()),
);

/** Puts this fork's response policy in front of the text a turn starts with. */
export const makeBetterT3TurnMessage = Effect.fn("BetterT3TurnMessages.makeTurn")(function* (
  settings: Pick<ServerSettings.ServerSettingsService["Service"], "getSettings">,
) {
  const voiceRanking = yield* readVoiceRanking;
  return Effect.fn("BetterT3TurnMessages.turn")(function* (input: {
    readonly appThread: OrchestrationV2AppThread;
    readonly run: OrchestrationV2Run;
    readonly session: ToolSession;
    readonly message: BetterT3TurnInput["message"];
  }) {
    const { message } = input;
    if (hasNoPolicy(message.text)) return message;
    const environment = yield* settings.getSettings.pipe(
      Effect.map(
        (current) =>
          resolveProjectSettings(current, input.appThread.projectId).settings.betterT3Environment,
      ),
      Effect.option,
    );
    const isEnabled = (feature: "chat.visualizations" | "chat.agentUi") =>
      Option.exists(environment, (flags) => resolveBetterT3FeatureFlag(flags, feature));
    const { providerInput } = applyAgentEnhancementsToProviderInput({
      providerInput: message.text,
      ...(input.run.voiceMode === true ? { voiceMode: { ranking: yield* voiceRanking } } : {}),
      visualizationsEnabled: isEnabled("chat.visualizations"),
      agentUiEnabled: isEnabled("chat.agentUi"),
      ...toolReach(input.session),
    });
    return { ...message, text: providerInput ?? message.text };
  });
});

/**
 * A spoken message steered into a run that is not a voice run carries the voice policy once
 * per run, so the provider keeps it for the rest of that turn. Every later one, and every one
 * steered into a voice run, is marked as a follow-up to what was said before.
 */
export const makeBetterT3Steer = Effect.fn("BetterT3TurnMessages.makeSteer")(function* (
  projections: Pick<ProjectionStoreV2Shape, "getThreadRecords">,
) {
  const voiceRanking = yield* readVoiceRanking;

  const voicePolicy = Effect.fn("BetterT3TurnMessages.voicePolicy")(function* (
    session: ToolSession,
    input: {
      readonly threadId: ThreadId;
      readonly message: OrchestrationV2ConversationMessage;
      readonly run: OrchestrationV2Run;
    },
  ) {
    const { message, run } = input;
    if (run.voiceMode === true) return markSpokenFollowUp;
    const earlier = yield* projections.getThreadRecords(input.threadId, ["messages"], {
      messageRunIds: [run.id],
      messageRoles: ["user"],
    });
    const followsSpoken = earlier.messages.some(
      (candidate) =>
        candidate.id !== message.id &&
        candidate.voiceMode === true &&
        DateTime.isLessThan(candidate.createdAt, message.createdAt),
    );
    if (followsSpoken) return markSpokenFollowUp;
    const ranking = yield* voiceRanking;
    return (text: string) =>
      applyAgentEnhancementsToProviderInput({
        providerInput: text,
        visualizationsEnabled: false,
        voiceMode: { ranking },
        ...toolReach(session),
      }).providerInput ?? text;
  });

  return Effect.fn("BetterT3TurnMessages.steer")(function* (
    session: BetterT3SessionRuntime,
    input: Parameters<typeof voicePolicy>[1],
  ) {
    if (input.message.voiceMode !== true) return session;
    const withPolicy = yield* voicePolicy(session, input);
    return {
      steerTurn: (steer: SteerInput) =>
        session.steerTurn({
          ...steer,
          message: {
            ...steer.message,
            text: hasNoPolicy(steer.message.text)
              ? steer.message.text
              : withPolicy(steer.message.text),
          },
        }),
    };
  });
});
