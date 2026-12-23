import { type ProviderInteractionMode } from "@t3tools/contracts";
import { type ServerProvider } from "@t3tools/contracts";
export function resolveActiveHarnessSession(
  thread:
    | {
        readonly harnessSync?:
          | import("@t3tools/contracts").OrchestrationHarnessSyncState
          | null
          | undefined;
      }
    | null
    | undefined,
  shell:
    | {
        readonly harnessSync?:
          | import("@t3tools/contracts").OrchestrationHarnessSyncState
          | null
          | undefined;
      }
    | null
    | undefined,
) {
  const sync = thread?.harnessSync === undefined ? shell?.harnessSync : thread.harnessSync;
  return sync?.activity === "active" ? sync : null;
}

export function resolveComposerInteractionMode(input: {
  planModeEnabled: boolean;
  provider: Pick<ServerProvider, "showInteractionModeToggle"> | null | undefined;
  interactionMode: ProviderInteractionMode;
}): { enabled: boolean; interactionMode: ProviderInteractionMode } {
  const enabled =
    input.planModeEnabled &&
    input.provider != null &&
    input.provider.showInteractionModeToggle !== false;
  return {
    enabled,
    // Chat needs no planning support, so it survives a provider or setting without Plan.
    interactionMode:
      input.interactionMode === "chat" ? "chat" : enabled ? input.interactionMode : "default",
  };
}
