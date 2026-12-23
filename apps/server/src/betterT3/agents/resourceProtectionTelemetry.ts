import {
  type HostPowerSnapshot,
  RESOURCE_MONITOR_PROTOCOL_VERSION,
  type ResourceMonitorProcessControlCommand,
  type ResourceMonitorProcessControlOperation,
  type ResourceMonitorProcessControlResultEvent,
} from "@t3tools/contracts";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as PubSub from "effect/PubSub";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Stream from "effect/Stream";

import type * as Native from "../../resourceTelemetry/NativeTelemetryClient.ts";

const PROCESS_CONTROL_REQUEST_TIMEOUT = Duration.seconds(10);

type ControlledProcesses = ResourceMonitorProcessControlCommand["processes"];

export interface BetterT3NativeTelemetry {
  readonly resourceProtectionSnapshots: Stream.Stream<
    Native.NativeTelemetrySnapshot,
    Native.NativeTelemetryClientError
  >;
  readonly suspendProcessTree: (
    leaseId: string,
    processes: ControlledProcesses,
  ) => Effect.Effect<void, Native.NativeTelemetryClientError>;
  readonly resumeProcessTree: (
    leaseId: string,
    processes: ControlledProcesses,
  ) => Effect.Effect<void, Native.NativeTelemetryClientError>;
}

export class NativeTelemetryProcessControlFailed extends Schema.TaggedError<NativeTelemetryProcessControlFailed>()(
  "NativeTelemetryProcessControlFailed",
  {
    operation: Schema.Literals(["suspend", "resume"]),
    leaseId: Schema.String,
    resumeRequired: Schema.Boolean,
    reason: Schema.String,
  },
) {
  override get message(): string {
    return `Resource monitor failed to ${this.operation} process tree for lease '${this.leaseId}': ${this.reason}`;
  }
}

export interface PendingProcessControlRequest {
  readonly operation: ResourceMonitorProcessControlOperation;
  readonly leaseId: string;
  readonly deferred: Deferred.Deferred<void, Native.NativeTelemetryClientError>;
}

export const completePendingProcessControlRequest = Effect.fn(
  "completePendingProcessControlRequest",
)(function* (
  pendingRequests: Ref.Ref<Map<string, PendingProcessControlRequest>>,
  event: ResourceMonitorProcessControlResultEvent,
): Effect.fn.Return<void> {
  const pending = yield* Ref.modify(pendingRequests, (requests) => {
    const request = requests.get(event.requestId);
    if (!request) return [Option.none(), requests] as const;
    const next = new Map(requests);
    next.delete(event.requestId);
    return [Option.some(request), next] as const;
  });
  if (Option.isNone(pending)) return;

  const request = pending.value;
  if (request.leaseId !== event.leaseId || request.operation !== event.operation) {
    yield* Deferred.fail(
      request.deferred,
      new NativeTelemetryProcessControlFailed({
        operation: request.operation,
        leaseId: request.leaseId,
        // A mismatched suspend receipt cannot prove whether the requested
        // lease acquired increments. Compensate with the original lease.
        resumeRequired: request.operation === "suspend",
        reason: "sidecar returned a mismatched process-control receipt",
      }),
    );
    return;
  }
  if (!event.success) {
    yield* Deferred.fail(
      request.deferred,
      new NativeTelemetryProcessControlFailed({
        operation: request.operation,
        leaseId: request.leaseId,
        resumeRequired: event.resumeRequired,
        reason: event.error || "sidecar rejected the process-control request",
      }),
    );
    return;
  }
  yield* Deferred.succeed(request.deferred, undefined);
});

export const failPendingProcessControlRequests = Effect.fn("failPendingProcessControlRequests")(
  function* (
    pendingRequests: Ref.Ref<Map<string, PendingProcessControlRequest>>,
    error: Native.NativeTelemetryClientError,
  ): Effect.fn.Return<void> {
    const requests = yield* Ref.getAndSet(pendingRequests, new Map());
    yield* Effect.forEach(requests.values(), (request) => Deferred.fail(request.deferred, error), {
      discard: true,
    });
  },
);

/** Suspends and resumes process trees through the resource monitor sidecar. */
export const makeBetterT3ProcessControl = Effect.fnUntraced(function* (input: {
  readonly state: Effect.Effect<
    Pick<Native.NativeTelemetryClientHealth, "status" | "hello" | "lastError"> & {
      readonly handle: Option.Option<ChildProcessSpawner.ChildProcessHandle>;
    }
  >;
  readonly canCommand: (
    status: Native.NativeTelemetryClientHealth["status"],
    hasHandle: boolean,
  ) => boolean;
  readonly write: (
    handle: ChildProcessSpawner.ChildProcessHandle,
    command: ResourceMonitorProcessControlCommand,
  ) => Effect.Effect<void, Native.NativeTelemetryClientError>;
  readonly errors: Pick<
    typeof Native,
    "NativeTelemetryCommandFailed" | "NativeTelemetryRequestTimedOut" | "NativeTelemetryUnavailable"
  >;
}) {
  const random = yield* SecureRandom.SecureRandom;
  const pendingRequests = yield* Ref.make(new Map<string, PendingProcessControlRequest>());

  const request = Effect.fn("resourceTelemetry.nativeTelemetryClient.requestProcessTreeControl")(
    function* (
      operation: ResourceMonitorProcessControlOperation,
      leaseId: string,
      processes: ControlledProcesses,
    ) {
      const current = yield* input.state;
      if (
        Option.isNone(current.handle) ||
        !input.canCommand(current.status, Option.isSome(current.handle))
      ) {
        return yield* new input.errors.NativeTelemetryUnavailable({
          reason: Option.getOrElse(current.lastError, () => "sidecar is not running"),
        });
      }
      if (!Option.exists(current.hello, (hello) => hello.capabilities.processSuspendResume)) {
        return yield* new input.errors.NativeTelemetryUnavailable({
          reason: "sidecar does not support process suspend and resume",
        });
      }

      const commandType =
        operation === "suspend" ? ("suspendProcessTree" as const) : ("resumeProcessTree" as const);
      const requestId = yield* random.uuidV4().pipe(
        Effect.mapError(
          (cause) =>
            new input.errors.NativeTelemetryCommandFailed({
              operation: "createProcessControlRequestId",
              cause,
            }),
        ),
      );
      const deferred = yield* Deferred.make<void, Native.NativeTelemetryClientError>();
      yield* Ref.update(pendingRequests, (pending) =>
        new Map(pending).set(requestId, { operation, leaseId, deferred }),
      );

      return yield* input
        .write(current.handle.value, {
          version: RESOURCE_MONITOR_PROTOCOL_VERSION,
          type: commandType,
          requestId,
          leaseId,
          processes,
        })
        .pipe(
          Effect.andThen(
            Deferred.await(deferred).pipe(
              Effect.timeoutOption(PROCESS_CONTROL_REQUEST_TIMEOUT),
              Effect.flatMap(
                Option.match({
                  onNone: () =>
                    Effect.fail(
                      new input.errors.NativeTelemetryRequestTimedOut({
                        operation: commandType,
                        timeoutMs: Duration.toMillis(PROCESS_CONTROL_REQUEST_TIMEOUT),
                      }),
                    ),
                  onSome: Effect.succeed,
                }),
              ),
            ),
          ),
          Effect.ensuring(
            Ref.update(pendingRequests, (pending) => {
              const next = new Map(pending);
              next.delete(requestId);
              return next;
            }),
          ),
        );
    },
  );

  return {
    complete: (event: ResourceMonitorProcessControlResultEvent) =>
      completePendingProcessControlRequest(pendingRequests, event),
    failPending: (error: Native.NativeTelemetryClientError) =>
      failPendingProcessControlRequests(pendingRequests, error),
    service: {
      suspendProcessTree: (leaseId, processes) => request("suspend", leaseId, processes),
      resumeProcessTree: (leaseId, processes) => request("resume", leaseId, processes),
    } satisfies Partial<BetterT3NativeTelemetry>,
  };
});

/** Resource protection samples at the full rate, whatever the host's power state. */
export const withBetterT3ProtectionInterval =
  (
    resolve: (snapshot: HostPowerSnapshot, liveSubscriberCount: number) => number,
    protectedIntervalMs: number,
  ) =>
  (
    snapshot: HostPowerSnapshot,
    liveSubscriberCount: number,
    resourceProtectionSubscriberCount: number,
  ) =>
    resourceProtectionSubscriberCount > 0
      ? protectedIntervalMs
      : resolve(snapshot, liveSubscriberCount);

type ControlUpdate = (current: Native.CollectionControl) => Native.CollectionControl;

/** Recomputes the sample interval after an update, because upstream's updates know no protection. */
export const withBetterT3ProtectionDemand =
  (
    resolveIntervalMs: ReturnType<typeof withBetterT3ProtectionInterval>,
    update: ControlUpdate,
  ): ControlUpdate =>
  (current) => {
    const next = update(current);
    return {
      ...next,
      sampleIntervalMs: resolveIntervalMs(
        next.hostPower,
        next.liveSubscriberCount,
        next.resourceProtectionSubscriberCount,
      ),
    };
  };

/** Snapshots for resource protection. They count as a live subscriber, so the sidecar streams. */
export const makeBetterT3ProtectionSnapshots = <A, E, R>(
  snapshots: PubSub.PubSub<A>,
  updateControl: (update: ControlUpdate) => Effect.Effect<void, E, R>,
) => {
  const changeDemand = Effect.fn(
    "resourceTelemetry.nativeTelemetryClient.changeResourceProtectionSubscriberCount",
  )(function* (delta: 1 | -1) {
    yield* updateControl((current) => ({
      ...current,
      liveSubscriberCount: Math.max(0, current.liveSubscriberCount + delta),
      resourceProtectionSubscriberCount: Math.max(
        0,
        current.resourceProtectionSubscriberCount + delta,
      ),
    }));
  });
  return Stream.unwrap(
    Effect.gen(function* () {
      const subscription = yield* PubSub.subscribe(snapshots);
      yield* Effect.acquireRelease(changeDemand(1), () => changeDemand(-1).pipe(Effect.ignore));
      return Stream.fromSubscription(subscription);
    }),
  );
};

export const betterT3NativeTelemetryTest = (
  overrides: Partial<Native.NativeTelemetryClient["Service"]>,
  unavailable: (reason: string) => Native.NativeTelemetryClientError,
): BetterT3NativeTelemetry => ({
  resourceProtectionSnapshots: overrides.snapshots ?? Stream.empty,
  suspendProcessTree: () =>
    Effect.fail(unavailable("No process suspend implementation was configured for this test.")),
  resumeProcessTree: () =>
    Effect.fail(unavailable("No process resume implementation was configured for this test.")),
});
