import { supportsDailyUsagePace } from "@t3tools/shared/usageLimits";
import {
  MAX_USAGE_PACE_SAMPLES,
  type ProviderUsageLimitsUpdate,
  type ServerProviderUsageLimits,
  type ServerProviderUsageWindow,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

const WINDOW_KIND_ORDER: Record<ServerProviderUsageWindow["kind"], number> = {
  session: 0,
  weekly: 1,
  monthly: 2,
  other: 3,
};

export function clampPercent(value: number): number {
  return Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : 0;
}

function sortWindows(
  windows: Iterable<ServerProviderUsageWindow>,
): ReadonlyArray<ServerProviderUsageWindow> {
  return [...windows].toSorted(
    (left, right) =>
      WINDOW_KIND_ORDER[left.kind] - WINDOW_KIND_ORDER[right.kind] ||
      left.id.localeCompare(right.id),
  );
}

export function makeUsageLimits(input: {
  readonly checkedAt: string;
  readonly windows: Iterable<ServerProviderUsageWindow>;
}): ServerProviderUsageLimits {
  return { checkedAt: input.checkedAt, windows: sortWindows(input.windows) };
}

export function makeUnavailableUsageLimits(input: {
  readonly checkedAt: string;
  readonly reason: "unsupported" | "probeFailed";
  readonly message?: string;
}): ServerProviderUsageLimits {
  return {
    checkedAt: input.checkedAt,
    windows: [],
    unavailable: {
      reason: input.reason,
      ...(input.message ? { message: input.message } : {}),
    },
  };
}

export function applyUsageLimitsUpdate(input: {
  readonly previous: ServerProviderUsageLimits | undefined;
  readonly update: ProviderUsageLimitsUpdate;
  readonly checkedAt: string;
}): ServerProviderUsageLimits | undefined {
  const { previous, update } = input;
  if (update.windows.length === 0 || previous?.unavailable?.reason === "unsupported") {
    return previous;
  }
  const merged = new Map(previous?.windows.map((window) => [window.id, window] as const));
  // Codex repeats unchanged limits on token ticks; avoid allocating snapshots for no-ops.
  let changed = false;
  for (const window of update.windows) {
    const existing = merged.get(window.id);
    const next: ServerProviderUsageWindow = {
      ...window,
      usedPercent: clampPercent(window.usedPercent),
      ...(window.resetsAt === undefined && existing?.resetsAt !== undefined
        ? { resetsAt: existing.resetsAt }
        : {}),
      ...(window.windowDurationMins === undefined && existing?.windowDurationMins !== undefined
        ? { windowDurationMins: existing.windowDurationMins }
        : {}),
    };
    const observed = withEstimate(next, existing);
    if (existing === undefined || !usageWindowEquals(existing, observed)) {
      merged.set(
        window.id,
        withUsageHistory(observed, input.checkedAt, existing, previous?.checkedAt),
      );
      changed = true;
    }
  }
  if (!changed && previous !== undefined) {
    return previous;
  }
  const unavailable =
    previous === undefined ? { reason: "probeFailed" as const } : previous.unavailable;
  return {
    ...makeUsageLimits({ checkedAt: input.checkedAt, windows: merged.values() }),
    ...(previous?.credentialFingerprint !== undefined
      ? { credentialFingerprint: previous.credentialFingerprint }
      : {}),
    ...(previous?.resetCredits !== undefined ? { resetCredits: previous.resetCredits } : {}),
    ...(previous?.zeroSpendCap ? { zeroSpendCap: true } : {}),
    ...(unavailable !== undefined ? { unavailable } : {}),
  };
}

function usageWindowEquals(a: ServerProviderUsageWindow, b: ServerProviderUsageWindow): boolean {
  return (
    a.id === b.id &&
    a.kind === b.kind &&
    a.label === b.label &&
    a.usedPercent === b.usedPercent &&
    a.estimatedUsedPercent === b.estimatedUsedPercent &&
    (a.modelIds === b.modelIds ||
      (a.modelIds !== undefined &&
        b.modelIds !== undefined &&
        a.modelIds.length === b.modelIds.length &&
        a.modelIds.every((id, index) => id === b.modelIds?.[index]))) &&
    (a.providerIds === b.providerIds ||
      (a.providerIds !== undefined &&
        b.providerIds !== undefined &&
        a.providerIds.length === b.providerIds.length &&
        a.providerIds.every((id, index) => id === b.providerIds?.[index]))) &&
    a.resetsAt === b.resetsAt &&
    a.windowDurationMins === b.windowDurationMins
  );
}

// Providers derive a window's reset time anew for each response, so it wanders by up to a second.
const RESET_DRIFT_MS = 60_000;

/** Whether the window still counts down the quota the earlier reading belonged to. */
function sameQuotaEpoch(
  previous: ServerProviderUsageWindow,
  window: ServerProviderUsageWindow,
): boolean {
  return (
    previous.windowDurationMins === window.windowDurationMins &&
    previous.usedPercent <= window.usedPercent &&
    (previous.resetsAt === window.resetsAt ||
      Math.abs(Date.parse(previous.resetsAt ?? "") - Date.parse(window.resetsAt ?? "")) <=
        RESET_DRIFT_MS)
  );
}

/** A report without an estimate keeps the earlier one until the provider's own number moves. */
function withEstimate(
  window: ServerProviderUsageWindow,
  previous: ServerProviderUsageWindow | undefined,
): ServerProviderUsageWindow {
  return window.estimatedUsedPercent === undefined &&
    previous?.estimatedUsedPercent !== undefined &&
    previous.kind === window.kind &&
    previous.usedPercent === window.usedPercent &&
    sameQuotaEpoch(previous, window)
    ? { ...window, estimatedUsedPercent: previous.estimatedUsedPercent }
    : window;
}

function withUsageHistory(
  window: ServerProviderUsageWindow,
  checkedAt: string,
  previous?: ServerProviderUsageWindow,
  previousCheckedAt?: string,
): ServerProviderUsageWindow {
  if (!supportsDailyUsagePace(window)) return window;
  if (window.usageHistorySource === "codex" && window.usageHistory?.length) return window;
  // Codex history comes from its transcripts; live ticks only keep it while the epoch holds.
  if (window.usageHistorySource === "codex" || previous?.usageHistorySource === "codex") {
    return {
      ...window,
      usageHistorySource: "codex",
      usageHistory:
        previous?.usageHistorySource === "codex" && sameQuotaEpoch(previous, window)
          ? (previous.usageHistory ?? [])
          : [],
    };
  }
  const sameWindow = previous?.kind === window.kind && sameQuotaEpoch(previous, window);
  const previousHistory = sameWindow
    ? (previous.usageHistory ??
      (previousCheckedAt ? [{ at: previousCheckedAt, usedPercent: previous.usedPercent }] : []))
    : [];
  const history = [
    ...new Map(
      [...previousHistory, ...(window.usageHistory ?? [])].map((sample) => [
        `${sample.at}:${sample.usedPercent}`,
        sample,
      ]),
    ).values(),
  ].toSorted((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const last = history.at(-1);
  // A late probe must not invent a usage increase at an earlier time.
  if (last && Date.parse(checkedAt) < Date.parse(last.at)) {
    return { ...window, usageHistorySource: "observed", usageHistory: [] };
  }
  const windowStart = Date.parse(window.resetsAt!) - window.windowDurationMins! * 60_000;
  const usageHistory =
    last?.usedPercent === window.usedPercent
      ? history
      : [...history, { at: checkedAt, usedPercent: window.usedPercent }];
  const resetIndex = usageHistory.findLastIndex(
    (sample, index) => index > 0 && sample.usedPercent < usageHistory[index - 1]!.usedPercent,
  );
  return {
    ...window,
    usageHistorySource: "observed",
    usageHistory: compactUsageHistory(
      usageHistory
        .slice(Math.max(0, resetIndex))
        .filter((sample) => Date.parse(sample.at) >= windowStart - RESET_DRIFT_MS),
      checkedAt,
    ),
  };
}

const HISTORY_LOOKBACK_MS = 48 * 60 * 60_000;
const HISTORY_BUCKET_MS = 15 * 60_000;

function compactUsageHistory(
  samples: NonNullable<ServerProviderUsageWindow["usageHistory"]>,
  checkedAt: string,
) {
  if (samples.length <= MAX_USAGE_PACE_SAMPLES) return samples;
  const since = Date.parse(checkedAt) - HISTORY_LOOKBACK_MS;
  let baseline: (typeof samples)[number] | undefined;
  const buckets = new Map<
    number,
    { first: (typeof samples)[number]; last: (typeof samples)[number] }
  >();
  for (const sample of samples) {
    const at = Date.parse(sample.at);
    if (at < since) {
      baseline = sample;
      continue;
    }
    const bucket = Math.floor(at / HISTORY_BUCKET_MS);
    buckets.set(bucket, { first: buckets.get(bucket)?.first ?? sample, last: sample });
  }
  return [
    ...new Set([
      ...(baseline ? [baseline] : []),
      ...[...buckets.values()].flatMap(({ first, last }) => [first, last]),
    ]),
  ].slice(-MAX_USAGE_PACE_SAMPLES);
}

export function resolveUsageLimitsAfterProbe(input: {
  readonly published: ServerProviderUsageLimits | undefined;
  readonly probed: ServerProviderUsageLimits | undefined;
}): ServerProviderUsageLimits | undefined {
  const { probed } = input;
  const changedAccount =
    input.published?.credentialFingerprint !== undefined &&
    probed?.credentialFingerprint !== undefined &&
    input.published.credentialFingerprint !== probed.credentialFingerprint;
  const published = changedAccount ? undefined : input.published;
  if (probed?.unavailable?.reason === "probeFailed" && published && !published.unavailable) {
    return published;
  }
  if (
    published &&
    probed &&
    !published.unavailable &&
    !probed.unavailable &&
    !probed.needsUsageAccess &&
    Date.parse(published.checkedAt) > Date.parse(probed.checkedAt)
  ) {
    return { ...probed, checkedAt: published.checkedAt, windows: published.windows };
  }
  if (!probed || probed.unavailable) return probed;
  return carryUsageHistory(published, probed);
}

/** Continues each window's pace history when a full report replaces the published limits. */
export function carryUsageHistory(
  previous: ServerProviderUsageLimits | undefined,
  next: ServerProviderUsageLimits,
): ServerProviderUsageLimits {
  return {
    ...next,
    windows: next.windows.map((window) => {
      const earlier = previous?.windows.find((candidate) => candidate.id === window.id);
      return withUsageHistory(
        withEstimate(window, earlier),
        next.checkedAt,
        earlier,
        previous?.checkedAt,
      );
    }),
  };
}

/** What a provider reports when its limits need the user's usage access first. */
const needsUsageAccessLimits: Effect.Effect<ServerProviderUsageLimits> = Effect.map(
  DateTime.now,
  (now) => ({ checkedAt: DateTime.formatIso(now), windows: [], needsUsageAccess: true }),
);

/** Runs a limits read that opens the provider's own sign-in files only once the user allows usage access. */
export const withUsageAccess = <E, R>(
  usageAccess: Effect.Effect<boolean>,
  read: Effect.Effect<ServerProviderUsageLimits, E, R>,
): Effect.Effect<ServerProviderUsageLimits, E, R> =>
  Effect.flatMap(usageAccess, (allowed) => (allowed ? read : needsUsageAccessLimits));
