import {
  DEFAULT_SERVER_SETTINGS,
  type VoiceModelRanking as VoiceModelRankingResult,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as ServerSettings from "../../serverSettings.ts";
import * as ProviderRegistry from "../ProviderRegistry.ts";
import * as ModelBenchmarks from "./ModelBenchmarks.ts";
import { rankVoiceModels } from "./ranking.ts";

export class VoiceModelRanking extends Context.Service<
  VoiceModelRanking,
  {
    /**
     * Rebuilt from the current providers on every call and never waits on the network.
     * `refresh` (a voice session starting) also re-probes providers, their usage limits and stale
     * benchmarks in the background.
     */
    readonly get: (input?: {
      readonly refresh?: boolean | undefined;
    }) => Effect.Effect<VoiceModelRankingResult>;
  }
>()("t3/provider/modelRanking/VoiceModelRanking") {}

const make = Effect.gen(function* () {
  const providers = yield* ProviderRegistry.ProviderRegistry;
  const settings = yield* ServerSettings.ServerSettingsService;
  const benchmarks = yield* ModelBenchmarks.ModelBenchmarks;
  const serviceScope = yield* Effect.scope;

  const get = Effect.fn("VoiceModelRanking.get")(function* (input?: {
    readonly refresh?: boolean | undefined;
  }) {
    if (input?.refresh === true) {
      // A provider check keeps the limits it last read, so they are read again on their own.
      yield* providers
        .refresh()
        .pipe(
          Effect.ignoreCause,
          Effect.andThen(providers.refreshUsageLimits()),
          Effect.ignoreCause,
          Effect.forkIn(serviceScope),
        );
      yield* benchmarks.refreshInBackground(ModelBenchmarks.BENCHMARKS_TTL_MS);
    }
    const current = yield* settings.getSettings.pipe(
      Effect.catchCause(() => Effect.succeed(DEFAULT_SERVER_SETTINGS)),
    );
    const result = rankVoiceModels({
      providers: yield* providers.getProviders,
      benchmarks: yield* benchmarks.current,
      settings: current.voiceMode,
      now: DateTime.toEpochMillis(yield* DateTime.now),
    });
    if (result.missingBenchmarks) {
      yield* benchmarks.refreshInBackground(ModelBenchmarks.BENCHMARKS_MISSING_MODEL_TTL_MS);
    }
    return result.ranking;
  });

  return VoiceModelRanking.of({ get });
});

export const layer = Layer.effect(VoiceModelRanking, make).pipe(
  Layer.provideMerge(ModelBenchmarks.layerOpenRouter),
);
