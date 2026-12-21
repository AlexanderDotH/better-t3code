import type {
  ModelSelection,
  ServerProvider,
  ServerProviderUsageWindow,
  TurnTokenUsage,
  UsageSpeed,
  UsageTokenTotals,
} from "@t3tools/contracts";

import {
  getModelSelectionBooleanOptionValue,
  getModelSelectionStringOptionValue,
} from "@t3tools/shared/model";

/** One reading of the whole-number percentage a provider reports for a quota window. */
export interface UsagePercentReading {
  readonly atMs: number;
  readonly usedPercent: number;
}

/** Tokens of one request, weighted by `weightedTokens`. */
export interface UsageTokenSample {
  readonly atMs: number;
  readonly speed: UsageSpeed;
  readonly tokens: number;
}

/** Percentage points one weighted token costs at each inference priority. */
export interface UsageRates {
  readonly pointsPerToken: Readonly<Record<UsageSpeed, number>>;
  /** One-point steps the rates were fitted on. */
  readonly samples: number;
}

const SPEEDS = ["standard", "fast", "ultrafast"] as const satisfies readonly UsageSpeed[];

// Where a priority has too few tokens to measure, its rate starts from this multiple of standard.
const PRIOR_SPEED_COST: Record<UsageSpeed, number> = { standard: 1, fast: 2, ultrafast: 3 };
// The prior weighs like this many one-point steps, so measured steps soon outweigh it.
const PRIOR_WEIGHT = 2;
const MIN_SAMPLES = 5;
// A whole-number reading hides up to one point at each end of a step.
const MAX_STEP_ERROR = 1.25;
// Below the next whole number, which only the provider can confirm.
const MAX_FRACTION = 0.9;

/**
 * Quotas follow cost closer than raw counts, so tokens count by the usual price ratio of their
 * type: cached input a tenth, cache writes a quarter more and output five times an input token.
 */
export function weightedTokens(totals: UsageTokenTotals): number {
  return (
    totals.uncachedInputTokens +
    totals.cachedInputTokens * 0.1 +
    totals.cacheCreationTokens * 1.25 +
    totals.outputTokens * 5
  );
}

interface Step {
  readonly atMs: number;
  readonly usedPercent: number;
  /** False for the first reading after a start or reset, which is not the moment of a change. */
  readonly rose: boolean;
}

/** The moments a window's whole number changed, from readings of one quota window in time order. */
function stepsOf(readings: readonly UsagePercentReading[]): Step[] {
  const steps: Step[] = [];
  for (const reading of readings) {
    const current = steps.at(-1)?.usedPercent;
    if (current === undefined || reading.usedPercent < current - 1) {
      // A drop of more than one point is a redeemed reset, not a concurrent session's older reading.
      steps.push({ ...reading, rose: false });
    } else if (reading.usedPercent > current) {
      steps.push({ ...reading, rose: true });
    }
  }
  return steps;
}

type SpeedTotals = Record<UsageSpeed, number>;

/** Answers "tokens per priority after `fromMs` up to `toMs`" for usage in time order. */
function tokensBetween(usage: readonly UsageTokenSample[]) {
  const times = usage.map((sample) => sample.atMs);
  const sums: SpeedTotals[] = [{ standard: 0, fast: 0, ultrafast: 0 }];
  for (const sample of usage) {
    const previous = sums.at(-1)!;
    sums.push({ ...previous, [sample.speed]: previous[sample.speed] + sample.tokens });
  }
  const countUpTo = (atMs: number) => {
    let low = 0;
    let high = times.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (times[middle]! <= atMs) low = middle + 1;
      else high = middle;
    }
    return low;
  };
  return (fromMs: number, toMs: number): SpeedTotals => {
    const start = sums[countUpTo(fromMs)]!;
    const end = sums[countUpTo(toMs)]!;
    return {
      standard: end.standard - start.standard,
      fast: end.fast - start.fast,
      ultrafast: end.ultrafast - start.ultrafast,
    };
  };
}

interface Sample {
  readonly points: number;
  readonly tokens: SpeedTotals;
}

const predict = (tokens: SpeedTotals, rates: SpeedTotals) =>
  SPEEDS.reduce((sum, speed) => sum + tokens[speed] * rates[speed], 0);

/** Least squares with rates kept at or above zero, pulled toward the prior by its weight. */
function fit(samples: readonly Sample[]): SpeedTotals | null {
  const priorTokens = samples.reduce(
    (sum, sample) => sum + predict(sample.tokens, PRIOR_SPEED_COST),
    0,
  );
  const points = samples.reduce((sum, sample) => sum + sample.points, 0);
  if (priorTokens <= 0 || points <= 0) return null;
  const standard = points / priorTokens;
  const prior: SpeedTotals = {
    standard,
    fast: standard * PRIOR_SPEED_COST.fast,
    ultrafast: standard * PRIOR_SPEED_COST.ultrafast,
  };
  // Each rate is solved as a multiple of its prior, so all three share one scale.
  const scale: SpeedTotals = { standard: 1, fast: 1, ultrafast: 1 };
  for (let round = 0; round < 24; round += 1) {
    let change = 0;
    for (const speed of SPEEDS) {
      let numerator = PRIOR_WEIGHT;
      let denominator = PRIOR_WEIGHT;
      for (const sample of samples) {
        const own = sample.tokens[speed] * prior[speed];
        if (own === 0) continue;
        const others = SPEEDS.reduce(
          (sum, other) =>
            other === speed ? sum : sum + sample.tokens[other] * prior[other] * scale[other],
          0,
        );
        numerator += own * (sample.points - others);
        denominator += own * own;
      }
      const next = Math.max(0, numerator / denominator);
      change = Math.max(change, Math.abs(next - scale[speed]));
      scale[speed] = next;
    }
    if (change < 0.0001) break;
  }
  return {
    standard: prior.standard * scale.standard,
    fast: prior.fast * scale.fast,
    ultrafast: prior.ultrafast * scale.ultrafast,
  };
}

/**
 * Measures what a percentage point of one limit costs in tokens at each priority. `quotas` holds
 * that limit's readings, one list per quota between two resets, and `usage` every request of the
 * account, all in time order. Steps that tokens on this machine cannot explain, such as use on
 * another device, are left out. Returns null until enough steps were seen.
 */
export function calibrateUsageRates(
  quotas: ReadonlyArray<readonly UsagePercentReading[]>,
  usage: readonly UsageTokenSample[],
): UsageRates | null {
  const between = tokensBetween(usage);
  const samples: Sample[] = [];
  for (const readings of quotas) {
    const steps = stepsOf(readings);
    for (let index = 1; index < steps.length; index += 1) {
      const from = steps[index - 1]!;
      const to = steps[index]!;
      // Only a span between two changes covers whole points.
      if (!from.rose || !to.rose) continue;
      samples.push({
        points: to.usedPercent - from.usedPercent,
        tokens: between(from.atMs, to.atMs),
      });
    }
  }
  return fitSteps(samples);
}

function fitSteps(steps: readonly Sample[]): UsageRates | null {
  const measured = steps.filter((step) => predict(step.tokens, PRIOR_SPEED_COST) > 0);
  if (measured.length < MIN_SAMPLES) return null;
  // A large jump from another device or one unusually expensive turn can dominate least squares.
  const costs = measured
    .map((step) => predict(step.tokens, PRIOR_SPEED_COST) / step.points)
    .sort((a, b) => a - b);
  const median = costs[Math.floor(costs.length / 2)]!;
  const samples = measured.filter((step) => {
    const cost = predict(step.tokens, PRIOR_SPEED_COST) / step.points;
    return cost >= median / 5 && cost <= median * 5;
  });
  if (samples.length < MIN_SAMPLES) return null;
  const first = fit(samples);
  if (first === null) return null;
  const explained = samples.filter(
    (sample) => Math.abs(sample.points - predict(sample.tokens, first)) <= MAX_STEP_ERROR,
  );
  if (explained.length < MIN_SAMPLES) return null;
  const rates = fit(explained);
  if (!rates) return null;
  for (const speed of SPEEDS) {
    if (!explained.some((sample) => sample.tokens[speed] > 0)) rates[speed] = 0;
  }
  return { pointsPerToken: rates, samples: explained.length };
}

/**
 * The percentage with the part the provider's whole number leaves out: tokens used since that
 * number last changed, at the measured rates. It stays below the next whole number, so a new
 * reading from the provider always replaces it. Undefined when the readings do not end at
 * `usedPercent`, since then the time of the last change is unknown.
 */
export function estimateUsedPercent(input: {
  readonly usedPercent: number;
  /** Readings of the window's current quota, in time order. */
  readonly readings: readonly UsagePercentReading[];
  readonly usage: readonly UsageTokenSample[];
  readonly rates: UsageRates;
}): number | undefined {
  const last = stepsOf(input.readings).at(-1);
  if (last === undefined || last.usedPercent !== input.usedPercent || input.usedPercent >= 100) {
    return undefined;
  }
  const since = emptyTotals();
  for (let index = input.usage.length - 1; index >= 0; index--) {
    const sample = input.usage[index]!;
    if (sample.atMs <= last.atMs) break;
    since[sample.speed] += sample.tokens;
  }
  return estimateFraction(input.usedPercent, predict(since, input.rates.pointsPerToken));
}

function estimateFraction(used: number, points: number) {
  if (!Number.isInteger(used) || used >= 100 || !Number.isFinite(points) || points < 0.05) {
    return undefined;
  }
  return used + Math.min(MAX_FRACTION, Math.round(points * 10) / 10);
}

export function turnUsageSample(usage: TurnTokenUsage, selection: ModelSelection) {
  const tier = getModelSelectionStringOptionValue(selection, "serviceTier");
  const speed: UsageSpeed =
    tier === "ultrafast"
      ? "ultrafast"
      : tier === "priority" ||
          tier === "fast" ||
          (tier === undefined && getModelSelectionBooleanOptionValue(selection, "fastMode"))
        ? "fast"
        : "standard";
  const cachedInputTokens = usage.cachedInputTokens ?? 0;
  const cacheCreationTokens = usage.cacheCreationTokens ?? 0;
  const tokens = weightedTokens({
    uncachedInputTokens: Math.max(
      0,
      (usage.inputTokens ?? 0) - cachedInputTokens - cacheCreationTokens,
    ),
    cachedInputTokens,
    cacheCreationTokens,
    outputTokens: usage.outputTokens ?? 0,
    reasoningTokens: usage.reasoningTokens ?? 0,
  });
  return { speed, tokens, model: usage.models?.[0] ?? selection.model };
}

interface Meter {
  window: ServerProviderUsageWindow;
  tokens: SpeedTotals;
  steps: Sample[];
  anchored: boolean;
  rates: UsageRates | null;
  fractional: boolean;
  lastEstimate: number | undefined;
}

const emptyTotals = (): SpeedTotals => ({ standard: 0, fast: 0, ultrafast: 0 });

function metersModel(provider: ServerProvider, window: ServerProviderUsageWindow, model: string) {
  if (window.modelIds && !window.modelIds.includes(model)) return false;
  if (window.providerIds && !window.providerIds.includes(model.split("/")[0]!)) return false;
  if (provider.driver === "opencode")
    return window.id.startsWith("go_") && model.startsWith("opencode-go/");
  if (provider.driver === "claudeAgent" && window.id.startsWith("seven_day_")) {
    return model
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .includes(window.id.slice("seven_day_".length));
  }
  if (provider.driver === "antigravity") {
    const slug = provider.models.find((m) => m.aliases?.includes(model))?.slug ?? model;
    return window.id.startsWith("gemini-")
      ? slug.startsWith("gemini-")
      : window.id.startsWith("3p-") && /^(claude|gpt)-/.test(slug);
  }
  if (provider.driver === "cursor") {
    return (
      window.id === "totalPercentUsed" ||
      window.id ===
        (/^(auto|default|grok|composer)/.test(model) ? "autoPercentUsed" : "apiPercentUsed")
    );
  }
  return window.kind !== "other" && window.id !== "individual";
}

/** One tracker per provider instance. Keep only the last 128 completed steps per account window. */
export function makeUsageEstimator() {
  const meters = new Map<string, Meter>();
  let identity: string | undefined;
  const observe = (provider: ServerProvider) => {
    const limits = provider.usageLimits;
    const account = JSON.stringify([
      provider.auth.email,
      provider.auth.workspaceId,
      provider.auth.label,
      limits?.credentialFingerprint,
    ]);
    if (identity !== account || !limits || limits.unavailable || limits.needsUsageAccess) {
      meters.clear();
      identity = account;
    }
    if (!limits || limits.unavailable || limits.needsUsageAccess) return;
    for (const id of meters.keys()) {
      if (!limits.windows.some((window) => window.id === id)) meters.delete(id);
    }
    for (const window of limits.windows) {
      const meter = meters.get(window.id);
      if (
        !meter ||
        meter.window.windowDurationMins !== window.windowDurationMins ||
        meter.window.kind !== window.kind
      ) {
        meters.set(window.id, {
          window,
          tokens: emptyTotals(),
          steps: [],
          anchored: false,
          rates: null,
          fractional: !Number.isInteger(window.usedPercent),
          lastEstimate: window.estimatedUsedPercent,
        });
        continue;
      }
      const previous = meter.window;
      const reset =
        previous.resetsAt !== window.resetsAt &&
        !(
          Math.abs(Date.parse(previous.resetsAt ?? "") - Date.parse(window.resetsAt ?? "")) <=
          60_000
        );
      const points = window.usedPercent - previous.usedPercent;
      if (!reset && points === 0) {
        // A fresh history scan already includes the live tokens up to its latest reading.
        if (window.estimatedUsedPercent !== meter.lastEstimate) {
          meter.window = window;
          meter.lastEstimate = window.estimatedUsedPercent;
          meter.tokens = emptyTotals();
        }
        continue;
      }
      meter.lastEstimate = window.estimatedUsedPercent;
      meter.window = window;
      meter.fractional ||= !Number.isInteger(window.usedPercent);
      if (
        !meter.fractional &&
        meter.anchored &&
        !reset &&
        points > 0 &&
        predict(meter.tokens, PRIOR_SPEED_COST) > 0
      ) {
        meter.steps.push({ points, tokens: meter.tokens });
        if (meter.steps.length > 128) meter.steps.shift();
        meter.rates = fitSteps(meter.steps);
      }
      meter.anchored = !reset && points > 0;
      meter.tokens = emptyTotals();
    }
  };

  function record(
    provider: ServerProvider,
    sample: ReturnType<typeof turnUsageSample>,
    now: number,
    historyRates?: (window: ServerProviderUsageWindow) => UsageRates | undefined,
  ) {
    const limits = provider.usageLimits;
    if (!limits || limits.needsUsageAccess || limits.unavailable) return limits;
    let changed = false;
    const windows = limits.windows.map((window) => {
      const meter = meters.get(window.id);
      if (
        !meter ||
        meter.fractional ||
        window.usedPercent >= 100 ||
        (window.resetsAt && Date.parse(window.resetsAt) <= now) ||
        !metersModel(provider, window, sample.model)
      )
        return window;
      const rates = historyRates?.(window) ?? meter.rates;
      meter.tokens[sample.speed] += sample.tokens;
      if (!rates) return window;
      const base = (meter.window.estimatedUsedPercent ?? window.usedPercent) - window.usedPercent;
      const estimate = estimateFraction(
        window.usedPercent,
        base + predict(meter.tokens, rates.pointsPerToken),
      );
      if (estimate === undefined || estimate === window.estimatedUsedPercent) return window;
      changed = true;
      meter.lastEstimate = estimate;
      return { ...window, estimatedUsedPercent: estimate };
    });
    return changed ? { ...limits, windows } : limits;
  }
  return { observe, record };
}
