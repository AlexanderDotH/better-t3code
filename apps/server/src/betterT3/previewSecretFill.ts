import type { EnvironmentId, PreviewTabId, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import type * as McpInvocationContext from "../mcp/McpInvocationContext.ts";

const DEFAULT_TIMEOUT_MS = 15_000;

/** Deliberately without a cause: browser and page text must never ride along with a secret fill. */
export class PreviewSecretFillError extends Schema.TaggedError<PreviewSecretFillError>()(
  "PreviewSecretFillError",
  {
    reason: Schema.Literals(["no_server_browser", "tab_not_found", "target_rejected", "failed"]),
  },
) {
  override get message(): string {
    switch (this.reason) {
      case "no_server_browser":
        return "Secrets can only be filled in this environment's server preview browser, and this agent's preview does not run there.";
      case "tab_not_found":
        return "No server preview tab of this agent was found to fill the secret into. Open the page with preview_open and pass its tabId.";
      case "target_rejected":
        return "The secret was not filled. The target must be an enabled password field in a frame on one of the item's websites; take a fresh snapshot and pass that field's locator.";
      case "failed":
        return "The secret could not be filled. Check preview_status, take a fresh snapshot and try again.";
    }
  }
}

export interface PreviewSecretFillRequest {
  readonly threadId: ThreadId;
  readonly agentSessionId: string;
  readonly tabId: PreviewTabId | undefined;
  readonly tabIdExplicit: boolean;
  readonly locator: string;
  readonly value: Redacted.Redacted<string>;
  readonly allowedHosts: ReadonlyArray<string>;
  readonly timeoutMs: number;
}

/** In-process hosts only: the wire `connect` cannot carry a function, so no client host ever sees a secret. */
export type HostFillSecret = (
  request: PreviewSecretFillRequest,
) => Effect.Effect<void, PreviewSecretFillError>;

export type FillSecret = (input: {
  readonly scope: McpInvocationContext.McpThreadInvocationScope;
  readonly tabId?: PreviewTabId;
  /** A snapshot locator; there is no focused-element fallback. */
  readonly locator: string;
  readonly value: Redacted.Redacted<string>;
  /** Lowercase hostnames from the item's websites; the field's frame must be on one of them or a subdomain. */
  readonly allowedHosts: ReadonlyArray<string>;
  readonly timeoutMs?: number;
}) => Effect.Effect<void, PreviewSecretFillError>;

interface Connections {
  readonly clients: ReadonlyMap<
    string,
    {
      readonly connectionId: string;
      readonly environmentId: EnvironmentId;
      readonly queue: unknown;
      readonly fillSecret: HostFillSecret | undefined;
    }
  >;
  readonly assignments: ReadonlyMap<
    string,
    {
      readonly clientId: string;
      readonly connectionId: string;
      readonly queue: unknown;
      readonly tabId?: PreviewTabId;
    }
  >;
}

/** Bypasses the broker's request stream: its events reach client hosts, and a secret must not. */
export const make = (broker: {
  readonly connections: Effect.Effect<Connections>;
  readonly assignmentKey: (scope: McpInvocationContext.McpThreadInvocationScope) => string;
  readonly responseGraceMs: number;
}): FillSecret =>
  Effect.fn("PreviewAutomationBroker.fillSecret")(function* (input) {
    const current = yield* broker.connections;
    const assignmentKey = broker.assignmentKey(input.scope);
    const assigned = current.assignments.get(assignmentKey);
    const assignedConnection = assigned ? current.clients.get(assigned.clientId) : undefined;
    const pinned =
      assigned !== undefined &&
      assignedConnection?.connectionId === assigned.connectionId &&
      assignedConnection.queue === assigned.queue &&
      assignedConnection.environmentId === input.scope.environmentId
        ? { connection: assignedConnection, tabId: assigned.tabId }
        : undefined;
    // A session pinned to another host keeps its tabs there, so it has nothing to fill here.
    const host =
      pinned?.connection ??
      Array.from(current.clients.values()).find(
        (connection) =>
          connection.environmentId === input.scope.environmentId &&
          connection.fillSecret !== undefined,
      );
    if (host?.fillSecret === undefined) {
      return yield* new PreviewSecretFillError({ reason: "no_server_browser" });
    }
    const timeoutMs = input.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const filled = yield* host
      .fillSecret({
        threadId: input.scope.thread.threadId,
        agentSessionId: assignmentKey,
        tabId: input.tabId ?? pinned?.tabId,
        tabIdExplicit: input.tabId !== undefined,
        locator: input.locator,
        value: input.value,
        allowedHosts: input.allowedHosts,
        timeoutMs,
      })
      .pipe(Effect.timeoutOption(timeoutMs + broker.responseGraceMs));
    if (Option.isNone(filled)) {
      return yield* new PreviewSecretFillError({ reason: "failed" });
    }
  });
