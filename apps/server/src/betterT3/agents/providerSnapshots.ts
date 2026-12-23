import type { ServerProvider } from "@t3tools/contracts";
import type { ProviderInstance } from "@t3tools/provider-core/server/driver";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import * as UsagePaceHistory from "../../provider/UsagePaceHistory.ts";

// Only the adapter knows whether it can run Deep Plans or app jobs, so clients learn it through the snapshot.
const withInstanceCapabilities = (instance: ProviderInstance, snapshot: ServerProvider) => {
  const provider: ServerProvider =
    instance.textGeneration.runAgentApp === undefined
      ? snapshot
      : { ...snapshot, supportsAgentApps: true };
  return Effect.suspend(() => instance.orchestrationAdapter.getCapabilities()).pipe(
    Effect.map((capabilities): ServerProvider =>
      capabilities.deepPlan?.supported === true
        ? {
            ...provider,
            deepPlanning: { version: 1, structuredPlans: true, durableExecution: true },
          }
        : provider,
    ),
    Effect.catchCause(() => Effect.succeed(provider)),
  );
};

export const withBetterT3SnapshotCapabilities = <
  Source extends {
    readonly getSnapshot: Effect.Effect<ServerProvider>;
    readonly refresh: Effect.Effect<ServerProvider>;
    readonly streamChanges: Stream.Stream<ServerProvider>;
  },
>(
  instance: ProviderInstance,
  source: Source,
): Source => ({
  ...source,
  getSnapshot: source.getSnapshot.pipe(
    Effect.flatMap((provider) => withInstanceCapabilities(instance, provider)),
  ),
  refresh: source.refresh.pipe(
    Effect.flatMap((provider) => withInstanceCapabilities(instance, provider)),
  ),
  streamChanges: source.streamChanges.pipe(
    Stream.mapEffect((provider) => withInstanceCapabilities(instance, provider)),
  ),
});

/** Stores each account's usage readings, so its daily pace survives a server restart. */
export const makeBetterT3UsagePaceRecorder = Effect.gen(function* () {
  const history = Context.get(
    yield* Layer.build(UsagePaceHistory.layer),
    UsagePaceHistory.UsagePaceHistory,
  );
  return (snapshot: ServerProvider): Effect.Effect<ServerProvider> => {
    const key = UsagePaceHistory.providerUsagePaceHistoryKey(snapshot);
    return key && snapshot.usageLimits
      ? history
          .record({ key, limits: snapshot.usageLimits })
          .pipe(Effect.map((usageLimits) => ({ ...snapshot, usageLimits })))
      : Effect.succeed(snapshot);
  };
});
