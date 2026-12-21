import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import { HttpClient, HttpClientResponse } from "effect/http";

import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import { ServerConfig } from "../../config.ts";
import {
  EMPTY_BENCHMARK_SNAPSHOT,
  type ModelBenchmarkEntry,
  type ModelBenchmarkSnapshot,
} from "./ranking.ts";

/** Public and keyless; the sort order is the only speed signal it publishes. */
const OPENROUTER_MODELS_URL = "https://openrouter.ai/api/v1/models?sort=throughput-high-to-low";

export const BENCHMARKS_TTL_MS = 60 * 60 * 1000;
/** Also the shortest gap between fetches, so a model the source lacks cannot cause a fetch loop. */
export const BENCHMARKS_MISSING_MODEL_TTL_MS = 5 * 60 * 1000;
const FETCH_TIMEOUT_MS = 10_000;

export class ModelBenchmarks extends Context.Service<
  ModelBenchmarks,
  {
    /** Never waits on the network: the data at hand, or none. */
    readonly current: Effect.Effect<ModelBenchmarkSnapshot>;
    /** Fetches in the background when the data at hand is older than `maxAgeMs`. */
    readonly refreshInBackground: (maxAgeMs: number) => Effect.Effect<void>;
  }
>()("t3/provider/modelRanking/ModelBenchmarks") {}

const NullableNumber = Schema.optional(Schema.NullOr(Schema.Number));
const OpenRouterModel = Schema.Struct({
  id: Schema.String,
  context_length: NullableNumber,
  pricing: Schema.optional(
    Schema.NullOr(
      Schema.Struct({
        completion: Schema.optional(Schema.NullOr(Schema.Union([Schema.String, Schema.Number]))),
      }),
    ),
  ),
  benchmarks: Schema.optional(
    Schema.NullOr(
      Schema.Struct({
        artificial_analysis: Schema.optional(
          Schema.NullOr(
            Schema.Struct({
              coding_agent_index: NullableNumber,
              intelligence_index: NullableNumber,
            }),
          ),
        ),
      }),
    ),
  ),
});
const decodeOpenRouterModel = Schema.decodeUnknownOption(OpenRouterModel);
const OpenRouterModelList = Schema.Struct({ data: Schema.Array(Schema.Unknown) });
const decodeOpenRouterModelList = Schema.decodeUnknownEffect(OpenRouterModelList);

const finiteOrNull = (value: number | string | null | undefined): number | null => {
  const parsed = typeof value === "string" ? Number(value) : value;
  return typeof parsed === "number" && Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
};

/** A changed shape drops the entries it breaks; positions still count every listed model. */
export function openRouterBenchmarkEntries(
  data: ReadonlyArray<unknown>,
): ReadonlyArray<ModelBenchmarkEntry> {
  return data.flatMap((raw, index) =>
    Option.match(decodeOpenRouterModel(raw), {
      onNone: () => [],
      onSome: (model) => {
        const scores = model.benchmarks?.artificial_analysis;
        return [
          {
            id: model.id,
            codingAgentIndex: finiteOrNull(scores?.coding_agent_index),
            intelligenceIndex: finiteOrNull(scores?.intelligence_index),
            completionUsdPerToken: finiteOrNull(model.pricing?.completion),
            contextTokens: finiteOrNull(model.context_length),
            speedRank: index + 1,
          },
        ];
      },
    }),
  );
}

const BenchmarkCacheFile = Schema.Struct({
  fetchedAtMs: Schema.Number,
  entries: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      codingAgentIndex: Schema.NullOr(Schema.Number),
      intelligenceIndex: Schema.NullOr(Schema.Number),
      completionUsdPerToken: Schema.NullOr(Schema.Number),
      contextTokens: Schema.NullOr(Schema.Number),
      speedRank: Schema.Number,
    }),
  ),
});
const BenchmarkCacheJson = Schema.fromJsonString(
  BenchmarkCacheFile as unknown as Schema.Codec<typeof BenchmarkCacheFile.Type>,
);
const decodeBenchmarkCache = Schema.decodeUnknownEffect(BenchmarkCacheJson);
const encodeBenchmarkCache = Schema.encodeEffect(BenchmarkCacheJson);

const makeOpenRouter = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const config = yield* ServerConfig;
  const httpClient = yield* HttpClient.HttpClient;
  const serviceScope = yield* Effect.scope;

  const cachePath = path.join(config.stateDir, "model-benchmarks.json");
  let snapshot = EMPTY_BENCHMARK_SNAPSHOT;
  let lastAttemptMs: number | null = null;
  const fetchSemaphore = yield* Semaphore.make(1);

  const ensureDiskCacheLoaded = yield* Effect.cached(
    fileSystem.readFileString(cachePath).pipe(
      Effect.flatMap((raw) => decodeBenchmarkCache(raw)),
      Effect.tap((cached) =>
        Effect.sync(() => {
          if (snapshot.fetchedAtMs === null) snapshot = cached;
        }),
      ),
      Effect.ignoreCause,
    ),
  );

  const refresh = Effect.fn("ModelBenchmarks.refresh")(function* (maxAgeMs: number) {
    yield* ensureDiskCacheLoaded;
    const now = yield* Clock.currentTimeMillis;
    // Disk caches cross restarts and clock changes, so a future timestamp counts as stale.
    const isWithin = (sinceMs: number | null, windowMs: number) =>
      sinceMs !== null && now >= sinceMs && now - sinceMs < windowMs;
    if (isWithin(snapshot.fetchedAtMs, maxAgeMs)) return;
    if (isWithin(lastAttemptMs, BENCHMARKS_MISSING_MODEL_TTL_MS)) return;
    lastAttemptMs = now;

    const entries = yield* httpClient.get(OPENROUTER_MODELS_URL).pipe(
      Effect.flatMap(HttpClientResponse.filterStatusOk),
      Effect.flatMap((response) => response.json),
      Effect.flatMap((json) => decodeOpenRouterModelList(json)),
      Effect.map((list) => openRouterBenchmarkEntries(list.data)),
      Effect.timeout(FETCH_TIMEOUT_MS),
      Effect.catchCause(() => Effect.succeed(null)),
    );
    if (entries === null || entries.length === 0) return;
    snapshot = { fetchedAtMs: now, entries };
    yield* encodeBenchmarkCache({ fetchedAtMs: now, entries }).pipe(
      Effect.flatMap((contents) => writeFileStringAtomically({ filePath: cachePath, contents })),
      Effect.provideService(FileSystem.FileSystem, fileSystem),
      Effect.provideService(Path.Path, path),
      Effect.ignoreCause,
    );
  });

  return ModelBenchmarks.of({
    current: ensureDiskCacheLoaded.pipe(Effect.map(() => snapshot)),
    refreshInBackground: Effect.fn("ModelBenchmarks.refreshInBackground")(function* (
      maxAgeMs: number,
    ) {
      yield* fetchSemaphore.withPermits(1)(refresh(maxAgeMs)).pipe(Effect.forkIn(serviceScope));
    }),
  });
});

export const layerOpenRouter = Layer.effect(ModelBenchmarks, makeOpenRouter);
