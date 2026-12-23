import { describe, expect, it } from "@effect/vitest";

import {
  ConnectionBlockedError,
  ConnectionTransientError,
  type SupervisorConnectionState,
} from "../connection/model.ts";
import { presentConnectionState } from "../connection/presentation.ts";

const LOST = new ConnectionTransientError({
  reason: "transport",
  detail: "Socket closed.",
  traceId: "trace-lost",
});
const REFUSED = new ConnectionBlockedError({
  reason: "authentication",
  detail: "Sign in again.",
});

describe("connection presentation", () => {
  it.each<{
    readonly state: Partial<SupervisorConnectionState>;
    readonly expected: Partial<ReturnType<typeof presentConnectionState>>;
  }>([
    {
      state: { phase: "backoff", lastFailure: LOST, retryAt: 250 },
      expected: {
        phase: "reconnecting",
        retry: { mode: "automatic", at: 250 },
        failure: {
          kind: "transient",
          reason: "transport",
          detail: "Socket closed.",
          traceId: "trace-lost",
        },
      },
    },
    {
      state: { phase: "blocked", lastFailure: REFUSED },
      expected: {
        phase: "error",
        retry: { mode: "manual", at: null },
        failure: {
          kind: "blocked",
          reason: "authentication",
          detail: "Sign in again.",
          traceId: null,
        },
      },
    },
    {
      state: { phase: "connected" },
      expected: { phase: "connected", retry: { mode: "none", at: null }, failure: null },
    },
  ])(
    "tells a client in the $state.phase phase when it retries and why it failed",
    ({ state, expected }) => {
      expect(
        presentConnectionState({
          desired: true,
          network: "online",
          phase: "available",
          stage: null,
          attempt: 2,
          generation: 0,
          lastFailure: null,
          retryAt: null,
          refusedRouteIds: [],
          ...state,
        }),
      ).toMatchObject({ network: "online", stage: null, attempt: 2, ...expected });
    },
  );
});
