import type {
  OrchestrationV2AppThread,
  OrchestrationV2Command,
  OrchestrationV2DomainEvent,
  OrchestrationV2ServerCommand,
  OrchestrationV2ThreadProjection,
  ThreadId,
} from "@t3tools/contracts";
import type * as Effect from "effect/Effect";
import type * as Ref from "effect/Ref";

import type { PendingOrchestrationEffectV2 } from "../../orchestration-v2/EffectOutbox.ts";
import type {
  OrchestratorDispatchError,
  OrchestratorProjectionError,
  OrchestratorThreadAlreadyExistsError,
  OrchestratorV2Error,
} from "../../orchestration-v2/Orchestrator.ts";
import type {
  ProjectionStoreV2,
  ProjectionStoreV2Error,
} from "../../orchestration-v2/ProjectionStore.ts";
import type {
  ProviderAdapterRegistryV2,
  ProviderAdapterRegistryV2Error,
} from "../../orchestration-v2/ProviderAdapterRegistry.ts";

export type PendingEvents = Ref.Ref<Array<OrchestrationV2DomainEvent>>;
export type PendingEffects = Ref.Ref<Array<PendingOrchestrationEffectV2>>;
export type CommandOf<Type extends OrchestrationV2ServerCommand["type"]> = Extract<
  OrchestrationV2ServerCommand,
  { readonly type: Type }
>;
export type MessageDispatchCommand = Extract<
  OrchestrationV2Command,
  { readonly type: "message.dispatch" }
>;
type CommandRef = Pick<OrchestrationV2ServerCommand, "commandId" | "type">;

/** The orchestrator's own helpers, handed over because its error classes live in its file. */
export interface OrchestratorTools {
  readonly projectionStore: ProjectionStoreV2["Service"];
  readonly findThread: (
    threadId: ThreadId,
  ) => Effect.Effect<OrchestrationV2AppThread | null, OrchestratorProjectionError>;
  readonly getProjectionWithPendingEvents: (
    threadId: ThreadId,
    events: PendingEvents,
  ) => Effect.Effect<OrchestrationV2ThreadProjection, OrchestratorV2Error>;
  readonly emit: (
    events: PendingEvents,
    command: OrchestrationV2ServerCommand,
  ) => <Event extends OrchestrationV2DomainEvent>(
    event: Omit<Event, "id">,
  ) => Effect.Effect<Event, OrchestratorDispatchError>;
  readonly mapDispatchError: (
    command: CommandRef,
  ) => <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, OrchestratorDispatchError, R>;
  readonly refuse: (command: CommandRef, cause: unknown) => OrchestratorDispatchError;
  readonly projectionError: (threadId: ThreadId, cause: unknown) => OrchestratorProjectionError;
}

/** What the fork's own commands need on top. */
export interface CommandTools extends OrchestratorTools {
  readonly providerAdapters: ProviderAdapterRegistryV2["Service"];
  readonly dispatchMessage: (
    command: MessageDispatchCommand,
    events: PendingEvents,
    effects: PendingEffects,
  ) => Effect.Effect<unknown, OrchestratorV2Error>;
  readonly dispatchThreadCreate: (
    command: CommandOf<"thread.create">,
    events: PendingEvents,
  ) => Effect.Effect<unknown, OrchestratorV2Error>;
  readonly recordSubagentFollowup: (
    command: MessageDispatchCommand,
    events: PendingEvents,
  ) => Effect.Effect<
    void,
    OrchestratorV2Error | ProjectionStoreV2Error | ProviderAdapterRegistryV2Error
  >;
  readonly threadExists: (
    command: CommandRef,
    threadId: ThreadId,
  ) => OrchestratorThreadAlreadyExistsError;
  readonly nextRunOrdinal: (projection: Pick<OrchestrationV2ThreadProjection, "runs">) => number;
  readonly nextTurnItemOrdinal: (
    projection: Pick<OrchestrationV2ThreadProjection, "thread" | "turnItems">,
  ) => Effect.Effect<number, OrchestratorProjectionError>;
}
