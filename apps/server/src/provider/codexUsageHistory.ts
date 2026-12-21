// @effect-diagnostics nodeBuiltinImport:off
import * as NodePath from "node:path";

import { MAX_USAGE_PACE_SAMPLES, type ServerProviderUsageLimits } from "@t3tools/contracts";
import type { TranscriptUsageFormat, UsageRecord } from "@t3tools/provider-core/server/usage";
import {
  calibrateUsageRates,
  estimateUsedPercent,
  weightedTokens,
  type UsageTokenSample,
  type UsageRates,
} from "@t3tools/provider-core/server/usageEstimate";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import {
  listTranscriptFiles,
  readTranscriptRecords,
  type TranscriptFile,
  type TranscriptParsePosition,
} from "../usage/usageTranscriptReader.ts";
import { CodexScanState, codexUsageFormat, initialCodexScanState } from "./Drivers/codexUsage.ts";
import { codexRateLimitsToUpdate } from "./codexUsageLimits.ts";

const HISTORY_LOOKBACK_MS = 48 * 60 * 60 * 1_000;
// A week of steps, so a new weekly quota starts with the rates the last one measured.
const ESTIMATE_LOOKBACK_MS = 7 * 24 * 60 * 60 * 1_000;
// Retain the first token event after every possible modern time-zone midnight.
const ACTIVITY_BUCKET_MS = 15 * 60 * 1_000;
const RESET_DRIFT_MS = 60 * 1_000;
const NativeWindow = Schema.Struct({
  used_percent: Schema.Number,
  window_minutes: Schema.optional(Schema.NullOr(Schema.Number)),
  resets_at: Schema.optional(Schema.NullOr(Schema.Number)),
});
const TokenCountRateLimits = Schema.Struct({
  type: Schema.Literal("event_msg"),
  timestamp: Schema.String,
  payload: Schema.Struct({
    type: Schema.Literal("token_count"),
    rate_limits: Schema.Struct({
      limit_id: Schema.optional(Schema.NullOr(Schema.String)),
      plan_type: Schema.optional(Schema.NullOr(Schema.String)),
      primary: Schema.optional(Schema.NullOr(NativeWindow)),
      secondary: Schema.optional(Schema.NullOr(NativeWindow)),
    }),
  }),
});
const decodeLine = Schema.decodeUnknownOption(Schema.fromJsonString(TokenCountRateLimits));
const decodeProjected = Schema.decodeUnknownOption(TokenCountRateLimits);

interface NativeUsageSample {
  readonly at: string;
  readonly usedPercent: number;
  readonly hasUsage: boolean;
  readonly resetsAt: string;
  readonly windowDurationMins: number;
}

function windowSamples(
  decoded: Option.Option<typeof TokenCountRateLimits.Type>,
  hasUsage: boolean,
): readonly NativeUsageSample[] {
  if (Option.isNone(decoded)) return [];
  const { timestamp: at, payload } = decoded.value;
  if (!Number.isFinite(Date.parse(at))) return [];
  const native = payload.rate_limits;
  const convert = (window: typeof NativeWindow.Type | null | undefined) =>
    window
      ? {
          usedPercent: window.used_percent,
          windowDurationMins: window.window_minutes ?? null,
          resetsAt: window.resets_at ?? null,
        }
      : null;
  const update = codexRateLimitsToUpdate({
    limitId: native.limit_id ?? null,
    planType: native.plan_type ?? null,
    primary: convert(native.primary),
    secondary: convert(native.secondary),
  });
  return (update?.windows ?? []).flatMap((window) =>
    window.resetsAt && window.windowDurationMins
      ? [
          {
            at,
            usedPercent: window.usedPercent,
            resetsAt: window.resetsAt,
            windowDurationMins: window.windowDurationMins,
            hasUsage,
          },
        ]
      : [],
  );
}

const CodexHistoryState = Schema.Struct({
  ...CodexScanState.fields,
  usageSinceSample: Schema.mutableKey(Schema.Boolean),
});
type CodexHistoryState = typeof CodexHistoryState.Type;

type HistoryRow = NativeUsageSample | UsageTokenSample;
const isTokenSample = (row: HistoryRow): row is UsageTokenSample => "tokens" in row;

// Codex's usage reducer supplies fork-copy suppression and billed usage. Request ledgers bill
// on their own line just before the token event that carries the rate limits.
const observe = (
  parsed: readonly UsageRecord[],
  state: CodexHistoryState,
  decode: () => Option.Option<typeof TokenCountRateLimits.Type>,
): readonly HistoryRow[] => {
  state.usageSinceSample ||= parsed.length > 0;
  const tokens =
    state.modelProvider && state.modelProvider !== "openai"
      ? []
      : parsed.map((record) => ({
          atMs: record.timestampMs,
          speed: record.speed,
          tokens: weightedTokens(record.totals),
        }));
  if (state.suppressingForkCopies) return tokens;
  const decoded = decode();
  if (Option.isNone(decoded)) return tokens;
  const hasUsage = state.usageSinceSample;
  state.usageSinceSample = false;
  return [...tokens, ...windowSamples(decoded, hasUsage)];
};

const codexPayloadFields = codexUsageFormat.selectFields["payload"];
const codexUsageHistoryFormat: TranscriptUsageFormat<CodexHistoryState, HistoryRow> = {
  ...codexUsageFormat,
  selectFields: {
    ...codexUsageFormat.selectFields,
    payload:
      codexPayloadFields === undefined || codexPayloadFields === true
        ? true
        : { ...codexPayloadFields, rate_limits: true },
  },
  parseLine: (line, state) =>
    observe(codexUsageFormat.parseLine(line, state), state, () =>
      line.includes('"rate_limits"') ? decodeLine(line) : Option.none(),
    ),
  parseProjected: (projected, state) =>
    observe(codexUsageFormat.parseProjected(projected, state), state, () =>
      decodeProjected(projected),
    ),
  state: {
    initial: () => ({ ...initialCodexScanState(), usageSinceSample: false }),
    schema: CodexHistoryState,
  },
};

function compactHistory(samples: readonly NativeUsageSample[], since: number) {
  const previous = new Map<string, NativeUsageSample>();
  const baselines = new Map<string, NativeUsageSample>();
  const activityBuckets = new Set<string>();
  const recent: NativeUsageSample[] = [];
  for (const sample of samples.toSorted((a, b) => Date.parse(a.at) - Date.parse(b.at))) {
    const at = Date.parse(sample.at);
    const key = `${sample.resetsAt}:${sample.windowDurationMins}`;
    if (at < since) {
      baselines.set(key, sample);
    } else {
      const bucket = `${key}:${Math.floor(at / ACTIVITY_BUCKET_MS)}`;
      if (
        previous.get(key)?.usedPercent !== sample.usedPercent ||
        (sample.hasUsage && !activityBuckets.has(bucket))
      ) {
        recent.push(sample);
      }
      if (sample.hasUsage) activityBuckets.add(bucket);
    }
    previous.set(key, sample);
  }
  return [...new Set([...baselines.values(), ...recent, ...previous.values()])].toSorted(
    (a, b) => Date.parse(a.at) - Date.parse(b.at),
  );
}

/** The whole number plus what tokens used since its last change add, at the rates the logs show. */
function withEstimate(
  window: ServerProviderUsageLimits["windows"][number],
  readings: readonly NativeUsageSample[],
  usage: readonly UsageTokenSample[],
  now: number,
  rateCache: Map<string, { reset: number; duration: number; rates: UsageRates }>,
) {
  const reset = Date.parse(window.resetsAt ?? "");
  if (!(reset > now) || !window.windowDurationMins || !Number.isInteger(window.usedPercent))
    return window;
  // One list per quota between two resets, the window's own quota among them.
  const quotas = new Map<number, { atMs: number; usedPercent: number }[]>();
  for (const sample of readings) {
    const atMs = Date.parse(sample.at);
    if (
      sample.windowDurationMins !== window.windowDurationMins ||
      atMs > now ||
      atMs < now - ESTIMATE_LOOKBACK_MS
    )
      continue;
    const sampleReset = Date.parse(sample.resetsAt);
    const key =
      [...quotas.keys()].find((known) => Math.abs(known - sampleReset) <= RESET_DRIFT_MS) ??
      sampleReset;
    const quota = quotas.get(key) ?? [];
    quota.push({ atMs, usedPercent: sample.usedPercent });
    quotas.set(key, quota);
  }
  const rates = calibrateUsageRates([...quotas.values()], usage);
  const current = [...quotas].find(([key]) => Math.abs(key - reset) <= RESET_DRIFT_MS)?.[1];
  if (rates && current?.length) {
    rateCache.set(window.id, { reset, duration: window.windowDurationMins, rates });
  }
  const estimatedUsedPercent =
    rates && current
      ? estimateUsedPercent({ usedPercent: window.usedPercent, readings: current, usage, rates })
      : undefined;
  return estimatedUsedPercent === undefined ? window : { ...window, estimatedUsedPercent };
}

/** Reads the CLI's own rollouts, so pace survives restarts and counts sessions started outside T3. */
export function makeCodexUsageHistoryReader(homePath: string) {
  const cache = new Map<
    string,
    {
      file: TranscriptFile;
      position: TranscriptParsePosition;
      samples: NativeUsageSample[];
      usage: UsageTokenSample[];
    }
  >();

  const rateCache = new Map<string, { reset: number; duration: number; rates: UsageRates }>();
  const historyRates = (window: ServerProviderUsageLimits["windows"][number]) => {
    const saved = rateCache.get(window.id);
    return saved &&
      saved.duration === window.windowDurationMins &&
      Math.abs(saved.reset - Date.parse(window.resetsAt ?? "")) <= RESET_DRIFT_MS
      ? saved.rates
      : undefined;
  };
  const read = async (
    limits: ServerProviderUsageLimits,
    estimate: boolean,
  ): Promise<ServerProviderUsageLimits> => {
    rateCache.clear();
    if (!limits.windows.some((window) => window.resetsAt && window.windowDurationMins)) {
      return limits;
    }
    const now = Date.parse(limits.checkedAt);
    const since = now - HISTORY_LOOKBACK_MS;
    const estimateSince = estimate ? now - ESTIMATE_LOOKBACK_MS : since;
    const listed = await Promise.all(
      ["sessions", "archived_sessions"].map((directory) =>
        listTranscriptFiles(NodePath.join(homePath, directory), estimateSince),
      ),
    );
    const files = listed.flatMap((entry) => entry.files);
    const paths = new Set(files.map((file) => file.path));
    for (const path of cache.keys()) {
      if (!paths.has(path)) cache.delete(path);
    }
    for (const file of files) {
      const previous = cache.get(file.path);
      if (previous?.file.size === file.size && previous.file.mtimeMs === file.mtimeMs) continue;
      const parsed = await readTranscriptRecords(
        file.path,
        codexUsageHistoryFormat,
        previous && file.size > previous.file.size ? previous.position : undefined,
      );
      if (!parsed) continue;
      const earlier = parsed.resumed ? previous : undefined;
      cache.set(file.path, {
        file,
        position: parsed.position,
        samples: compactHistory(
          [
            ...(earlier?.samples ?? []),
            ...parsed.records.filter((row): row is NativeUsageSample => !isTokenSample(row)),
          ],
          estimateSince,
        ),
        usage: [...(earlier?.usage ?? []), ...parsed.records.filter(isTokenSample)].filter(
          (sample) => sample.atMs >= estimateSince,
        ),
      });
    }
    const entries = [...cache.values()];
    const readings = compactHistory(
      entries.flatMap((entry) => entry.samples),
      estimateSince,
    );
    const samples = compactHistory(readings, since);
    const usage = entries
      .flatMap((entry) => entry.usage)
      .filter((sample) => sample.atMs >= estimateSince && sample.atMs <= now)
      .toSorted((a, b) => a.atMs - b.atMs);
    return {
      ...limits,
      windows: limits.windows.map((reported) => {
        const window = estimate
          ? withEstimate(reported, readings, usage, now, rateCache)
          : reported;
        if (window.kind !== "weekly") return window;
        // Codex derives each response's reset time anew, so one window's reset drifts by seconds.
        const history = samples.filter(
          (sample) =>
            Math.abs(Date.parse(sample.resetsAt) - Date.parse(window.resetsAt ?? "")) <=
              RESET_DRIFT_MS &&
            sample.windowDurationMins === window.windowDurationMins &&
            Date.parse(sample.at) <= now,
        );
        // Concurrent sessions can report a rounded snapshot one point behind;
        // only a larger drop means a redeemed allowance with the same reset date.
        const resetIndex = history.findLastIndex(
          (sample, index) => index > 0 && sample.usedPercent < history[index - 1]!.usedPercent - 1,
        );
        return {
          ...window,
          usageHistorySource: "codex" as const,
          usageHistory: ((history.at(-1)?.usedPercent ?? 0) > window.usedPercent + 1 ? [] : history)
            .slice(Math.max(0, resetIndex))
            .filter((sample) => sample.usedPercent <= window.usedPercent)
            .slice(-MAX_USAGE_PACE_SAMPLES)
            .map(({ at, usedPercent, hasUsage }) => ({ at, usedPercent, hasUsage })),
        };
      }),
    };
  };

  const readHistory = Effect.fn("CodexUsageHistory.read")(function* (
    limits: ServerProviderUsageLimits,
    estimate = true,
  ) {
    return yield* Effect.promise(() => read(limits, estimate).catch(() => limits));
  });
  return Object.assign(readHistory, { historyRates });
}
