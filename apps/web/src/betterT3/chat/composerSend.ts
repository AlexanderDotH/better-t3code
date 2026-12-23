import type { StartThreadTurnInput } from "@t3tools/client-runtime/operations";
import type { AgentAppId, ComposerMode, ProviderInteractionMode } from "@t3tools/contracts";

/** What the composer chose for one message beyond the plain turn the shared send code builds. */
export interface BetterT3TurnExtras {
  readonly composerMode: ComposerMode;
  readonly interactionMode: ProviderInteractionMode;
  readonly planModeEnabled: boolean;
  /** A voice mode sentence. */
  readonly voice: boolean;
  readonly fetchMode: "repository-exploration" | undefined;
  /** The saved app the draft thread edits. */
  readonly editedAppId: AgentAppId | undefined;
}

/**
 * Applied after the turn is built, so these fields replace whatever the shared send code put
 * there, such as its default interaction mode.
 */
export function withBetterT3TurnFields(
  input: StartThreadTurnInput,
  extras: BetterT3TurnExtras,
): StartThreadTurnInput {
  const createThread = input.bootstrap?.createThread;
  return {
    ...input,
    interactionMode: extras.interactionMode,
    allowAgentPlanMode: extras.planModeEnabled,
    ...(extras.voice ? { voiceMode: true } : {}),
    ...(extras.composerMode === "deep-plan" ? { deepPlanning: true } : {}),
    ...(extras.fetchMode === undefined ? {} : { fetchMode: extras.fetchMode }),
    ...(input.bootstrap && createThread
      ? {
          bootstrap: {
            ...input.bootstrap,
            createThread: {
              ...createThread,
              interactionMode: extras.interactionMode,
              ...(extras.editedAppId ? { editedAppId: extras.editedAppId } : {}),
            },
          },
        }
      : {}),
  };
}
