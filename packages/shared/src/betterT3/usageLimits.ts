import {
  MAX_USAGE_PACE_SAMPLES,
  type ServerProvider,
  type ServerProviderUsageLimits,
  type ServerProviderUsageWindow,
} from "@t3tools/contracts";

import type { LimitPoolWindow } from "../usageLimits.ts";

export type UsageWindowAccount = {
  readonly driver: ServerProvider["driver"];
  readonly windows: ReadonlyArray<ServerProviderUsageWindow>;
};

export function resetMillis(window: ServerProviderUsageWindow): number | null {
  if (window.resetsAt === undefined) return null;
  const at = Date.parse(window.resetsAt);
  return Number.isFinite(at) ? at : null;
}

function isUsageWindowExhausted(window: ServerProviderUsageWindow, now: number): boolean {
  const resetsAt = Date.parse(window.resetsAt ?? "");
  return window.usedPercent >= 100 && (!Number.isFinite(resetsAt) || resetsAt > now);
}

/** The windows of one account, without a total that repeats another window. */
export function betterT3AccountWindows(
  account: UsageWindowAccount,
  cursorUsageWindowRank: (id: string) => number,
): ReadonlyArray<ServerProviderUsageWindow> {
  if (account.driver !== "cursor") return account.windows;
  const auto = account.windows.find((window) => window.id === "autoPercentUsed");
  const total = account.windows.find((window) => window.id === "totalPercentUsed");
  const hasApi = account.windows.some((window) => window.id === "apiPercentUsed");
  const hideTotal =
    auto !== undefined &&
    (hasApi ||
      (account.windows.length === 2 &&
        total !== undefined &&
        total.usedPercent === auto.usedPercent &&
        total.resetsAt === auto.resetsAt));
  return account.windows
    .filter((window) => !hideTotal || window !== total)
    .sort((left, right) => cursorUsageWindowRank(left.id) - cursorUsageWindowRank(right.id));
}

export function betterT3UsageWindows({
  displayLimitWindows,
  exhaustedUsageWindow,
}: {
  readonly displayLimitWindows: (
    account: UsageWindowAccount,
  ) => ReadonlyArray<ServerProviderUsageWindow>;
  readonly exhaustedUsageWindow: (
    provider: ServerProvider,
    now: number,
    model: string,
  ) => ServerProviderUsageWindow | undefined;
}) {
  return {
    compactUsageWindow(account: UsageWindowAccount, now: number) {
      const windows = displayLimitWindows(account);
      return (
        windows.find((window) => isUsageWindowExhausted(window, now)) ??
        windows.find((window) => window.kind === "session") ??
        windows.find((window) => window.kind === "weekly") ??
        windows[0]
      );
    },
    /**
     * How much of the tightest limit that meters `model` is left, in percent. Null when the provider
     * reports no limit for it, so a per-use account is not mistaken for a full one.
     */
    usageLeftPercent(provider: ServerProvider, now: number, model: string): number | null {
      const limits = provider.usageLimits;
      if (limits === undefined || limits.unavailable !== undefined || limits.needsUsageAccess) {
        return null;
      }
      // The driver rules for which window meters which model live in `exhaustedUsageWindow`, so ask
      // it with every window that is as used as this one counted as spent.
      const meters = (percent: number) => {
        const windows = limits.windows.map((window) => ({
          ...window,
          usedPercent: window.usedPercent >= percent ? 100 : 0,
        }));
        const spent = { ...provider, usageLimits: { ...limits, windows } };
        return exhaustedUsageWindow(spent, now, model) !== undefined;
      };
      const used = limits.windows.map((window) => window.usedPercent).filter(meters);
      return used.length === 0 ? null : 100 - Math.min(100, Math.max(...used));
    },
  };
}

/** Per account, the credit balance of the freshest reading that reports one. */
export function betterT3AccountCredits() {
  const readings = new Map<string, ServerProviderUsageLimits>();
  return {
    add(key: string, limits: ServerProviderUsageLimits) {
      const previous = readings.get(key);
      if (
        limits.accountCredits &&
        (!previous || Date.parse(limits.checkedAt) > Date.parse(previous.checkedAt))
      ) {
        readings.set(key, limits);
      }
    },
    of(key: string) {
      const accountCredits = readings.get(key)?.accountCredits;
      return accountCredits ? { accountCredits } : {};
    },
  };
}

/** `windows` with the pace samples another reading of the same account has for them. */
export function betterT3MergedWindows(
  driver: ServerProvider["driver"],
  windows: ReadonlyArray<ServerProviderUsageWindow>,
  others: ReadonlyArray<ServerProviderUsageWindow>,
): ReadonlyArray<ServerProviderUsageWindow> {
  return windows.map((window) => {
    const other = others.find(
      (candidate) =>
        candidate.kind === window.kind &&
        (driver === "codex" || candidate.id === window.id) &&
        candidate.resetsAt === window.resetsAt &&
        candidate.windowDurationMins === window.windowDurationMins &&
        candidate.usedPercent <= window.usedPercent,
    );
    if (!other?.usageHistory?.length) return window;
    const samples = new Map(
      [...other.usageHistory, ...(window.usageHistory ?? [])].map((sample) => [
        `${sample.at}:${sample.usedPercent}:${sample.hasUsage ?? false}`,
        sample,
      ]),
    );
    return {
      ...window,
      usageHistorySource:
        window.usageHistorySource === "codex" || other.usageHistorySource === "codex"
          ? ("codex" as const)
          : (window.usageHistorySource ?? other.usageHistorySource),
      usageHistory: [...samples.values()]
        .sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
        .slice(-MAX_USAGE_PACE_SAMPLES),
    };
  });
}

export function displayUsedPercent(window: ServerProviderUsageWindow) {
  return Math.max(0, Math.min(100, window.estimatedUsedPercent ?? window.usedPercent));
}

function roundPercent(value: number) {
  return Math.round(value * 10) / 10;
}

export function betterT3RemainingPercent(window: ServerProviderUsageWindow): number {
  return roundPercent(100 - displayUsedPercent(window));
}

export function remainingPercentLabel(window: ServerProviderUsageWindow | LimitPoolWindow) {
  return "members" in window ? window.remainingPercent : betterT3RemainingPercent(window);
}

export function usageWindowLabel(window: ServerProviderUsageWindow): string {
  return window.kind === "session" &&
    window.windowDurationMins === 300 &&
    window.label === "Session"
    ? "5-hour"
    : window.label;
}

/** Pools name and round their windows like single accounts: to one decimal. */
export function betterT3PoolWindow(
  first: ServerProviderUsageWindow,
  usedPercent: number,
): Partial<Pick<LimitPoolWindow, "label" | "usedPercent" | "remainingPercent">> {
  return {
    label: usageWindowLabel(first),
    usedPercent: roundPercent(usedPercent),
    remainingPercent: roundPercent(100 - usedPercent),
  };
}

export interface BetterT3ResetCreditChoiceFields {
  readonly label: string;
  readonly detail: string | null;
  /** Includes resets that cannot be used yet, unlike `availableCount`. */
  readonly bankedCount: number;
}
