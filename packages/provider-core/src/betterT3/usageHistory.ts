import {
  MAX_USAGE_PACE_SAMPLES,
  type ServerProviderUsageLimits,
  type ServerProviderUsageWindow,
} from "@t3tools/contracts";
import { supportsDailyUsagePace } from "@t3tools/shared/usageLimits";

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

/** A reported window with its earlier estimate and pace history, or `existing` when nothing moved. */
export function betterT3Window(
  equals: (a: ServerProviderUsageWindow, b: ServerProviderUsageWindow) => boolean,
  input: {
    readonly previous: ServerProviderUsageLimits | undefined;
    readonly checkedAt: string;
  },
  existing: ServerProviderUsageWindow | undefined,
  next: ServerProviderUsageWindow,
): ServerProviderUsageWindow {
  const observed = withEstimate(next, existing);
  return existing !== undefined && equals(existing, observed)
    ? existing
    : withUsageHistory(observed, input.checkedAt, existing, input.previous?.checkedAt);
}

export const betterT3UsageIdentity = (previous: ServerProviderUsageLimits | undefined) =>
  previous?.credentialFingerprint === undefined
    ? {}
    : { credentialFingerprint: previous.credentialFingerprint };

/** A probe of another account starts over; the same account continues its pace history. */
export const betterT3AfterProbe =
  <
    Input extends {
      readonly published: ServerProviderUsageLimits | undefined;
      readonly probed: ServerProviderUsageLimits | undefined;
    },
  >(
    resolve: (input: Input) => ServerProviderUsageLimits | undefined,
  ) =>
  (input: Input): ServerProviderUsageLimits | undefined => {
    const { probed } = input;
    const changedAccount =
      input.published?.credentialFingerprint !== undefined &&
      probed?.credentialFingerprint !== undefined &&
      input.published.credentialFingerprint !== probed.credentialFingerprint;
    const published = changedAccount ? undefined : input.published;
    return resolve({
      ...input,
      published,
      probed: probed && !probed.unavailable ? carryUsageHistory(published, probed) : probed,
    });
  };
