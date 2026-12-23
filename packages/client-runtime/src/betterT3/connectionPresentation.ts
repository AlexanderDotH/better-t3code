import type {
  ConnectionAttemptError,
  ConnectionAttemptStage,
  ConnectionBlockedReason,
  ConnectionTransientReason,
  NetworkStatus,
  SupervisorConnectionState,
} from "../connection/model.ts";
import type { EnvironmentConnectionPresentation } from "../connection/presentation.ts";

export type EnvironmentConnectionFailure =
  | {
      readonly kind: "transient";
      readonly reason: ConnectionTransientReason;
      readonly detail: string;
      readonly traceId: string | null;
    }
  | {
      readonly kind: "blocked";
      readonly reason: ConnectionBlockedReason;
      readonly detail: string;
      readonly traceId: string | null;
    };

export type EnvironmentConnectionRetry =
  | {
      readonly mode: "none" | "manual";
      readonly at: null;
    }
  | {
      readonly mode: "automatic";
      readonly at: number | null;
    };

export interface BetterT3ConnectionFields {
  readonly network?: NetworkStatus;
  readonly stage?: ConnectionAttemptStage | null;
  readonly attempt?: number;
  readonly failure?: EnvironmentConnectionFailure | null;
  readonly retry?: EnvironmentConnectionRetry;
}

export type BetterT3ConnectionStatus = Pick<EnvironmentConnectionPresentation, "phase" | "error"> &
  Partial<Pick<EnvironmentConnectionPresentation, "i18nError" | "awaitingApproval" | "traceId">>;

function presentConnectionFailure(
  failure: ConnectionAttemptError | null,
): EnvironmentConnectionFailure | null {
  if (failure === null) return null;
  switch (failure._tag) {
    case "ConnectionTransientError":
      return {
        kind: "transient",
        reason: failure.reason,
        detail: failure.detail,
        traceId: failure.traceId ?? null,
      };
    case "ConnectionBlockedError":
      return {
        kind: "blocked",
        reason: failure.reason,
        detail: failure.detail,
        traceId: failure.traceId ?? null,
      };
  }
}

function presentConnectionRetry(state: SupervisorConnectionState): EnvironmentConnectionRetry {
  if (state.phase === "backoff") {
    return { mode: "automatic", at: state.retryAt };
  }
  if (state.phase === "connecting" && state.lastFailure?._tag === "ConnectionTransientError") {
    return { mode: "automatic", at: null };
  }
  if (state.phase === "blocked") {
    return { mode: "manual", at: null };
  }
  return { mode: "none", at: null };
}

export const betterT3ConnectionState =
  (
    presentPhase: (
      state: SupervisorConnectionState,
    ) => Omit<EnvironmentConnectionPresentation, keyof BetterT3ConnectionFields>,
  ) =>
  (state: SupervisorConnectionState): EnvironmentConnectionPresentation => ({
    network: state.network,
    stage: state.stage,
    attempt: state.attempt,
    failure: presentConnectionFailure(state.lastFailure),
    retry: presentConnectionRetry(state),
    ...presentPhase(state),
  });

export const sameBetterT3ConnectionFields = (
  left: BetterT3ConnectionFields,
  right: BetterT3ConnectionFields,
): boolean =>
  left.network === right.network &&
  left.stage === right.stage &&
  left.attempt === right.attempt &&
  left.retry?.mode === right.retry?.mode &&
  left.retry?.at === right.retry?.at &&
  left.failure?.kind === right.failure?.kind &&
  left.failure?.reason === right.failure?.reason &&
  left.failure?.detail === right.failure?.detail &&
  left.failure?.traceId === right.failure?.traceId;
