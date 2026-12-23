import type { ServerProviderUsageWindow, UsagePacingWorkdayHours } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

import { betterT3RemainingPercent, resetMillis } from "./usageLimits.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export type DailyUsagePaceStatus =
  | "unknown"
  | "waiting"
  | "estimating"
  | "good"
  | "fast"
  | "exceeded";

export function supportsDailyUsagePace(window: ServerProviderUsageWindow): boolean {
  return (
    window.kind !== "session" &&
    Number.isFinite(window.windowDurationMins) &&
    (window.windowDurationMins ?? 0) * MINUTE >= DAY &&
    resetMillis(window) !== null
  );
}

/** A daily share of the quota; native usage timestamps take precedence over quota ticks. */
export function dailyUsagePace(
  window: ServerProviderUsageWindow,
  now: number,
  workdayHours: UsagePacingWorkdayHours,
) {
  const resetsAt = resetMillis(window);
  const observedAt = window.usageHistory?.at(-1)?.at;
  // Limits views freeze their opening clock; a newer observation advances it without a timer.
  const measuredAt = observedAt ? Math.max(now, Date.parse(observedAt)) : now;
  if (
    !supportsDailyUsagePace(window) ||
    resetsAt === null ||
    resetsAt <= measuredAt ||
    resetsAt - measuredAt > (window.windowDurationMins ?? 0) * MINUTE ||
    !Number.isFinite(measuredAt)
  ) {
    return null;
  }
  const dayStart = DateTime.startOf(DateTime.makeZonedUnsafe(measuredAt), "day");
  const dayStartMillis = DateTime.toEpochMillis(dayStart);
  const dayEndMillis = DateTime.toEpochMillis(DateTime.add(dayStart, { days: 1 }));
  const samples = window.usageHistory ?? [];
  const baseline =
    samples.findLast((sample) => Date.parse(sample.at) <= dayStartMillis) ?? samples[0];
  const partial =
    !baseline || (Date.parse(baseline.at) > dayStartMillis && baseline.usedPercent > 0);
  const firstUsage = baseline
    ? samples.find(
        (sample) =>
          Date.parse(sample.at) >= dayStartMillis &&
          (window.usageHistorySource === "codex"
            ? sample.hasUsage === true
            : sample.usedPercent > baseline.usedPercent),
      )
    : undefined;
  const startedAt = firstUsage ? Date.parse(firstUsage.at) : null;
  const allocationAt = startedAt ?? measuredAt;
  const daysLeft = Math.max(1, Math.ceil((resetsAt - allocationAt) / DAY));
  const remainingAtDayStart = 100 - (baseline?.usedPercent ?? window.usedPercent);
  const windowDays = ((window.windowDurationMins ?? 0) * MINUTE) / DAY;
  // Bank earlier days' unused shares, then reserve an even share for each remaining day.
  const catchUpPercent =
    baseline && !partial && windowDays > 0
      ? Math.max(0, (100 * (windowDays - daysLeft)) / windowDays - baseline.usedPercent)
      : 0;
  const regularDailyBudgetPercent = (remainingAtDayStart - catchUpPercent) / daysLeft;
  const dailyBudgetPercent = regularDailyBudgetPercent + catchUpPercent;
  const todayUsedPercent =
    baseline && !partial ? Math.max(0, window.usedPercent - baseline.usedPercent) : null;
  const workdayStart = workdayHours === 8 ? (startedAt ?? measuredAt) : dayStartMillis;
  const pacingHours = Math.min(
    workdayHours,
    (Math.min(resetsAt, dayEndMillis) - workdayStart) / HOUR,
  );
  const elapsed =
    startedAt === null
      ? 0
      : Math.max(0, measuredAt - (workdayHours === 8 ? startedAt : dayStartMillis));
  const expectedUsedPercent =
    catchUpPercent + regularDailyBudgetPercent * Math.min(1, elapsed / (pacingHours * HOUR));
  const paceOverPercent =
    todayUsedPercent !== null && elapsed >= 15 * MINUTE && expectedUsedPercent > 0
      ? Math.max(0, (todayUsedPercent / expectedUsedPercent - 1) * 100)
      : null;
  // Provider percentages are rounded; one point of noise must not become a warning.
  const tolerance = Math.max(1, regularDailyBudgetPercent * 0.1);
  const status: DailyUsagePaceStatus =
    todayUsedPercent === null
      ? "unknown"
      : todayUsedPercent > dailyBudgetPercent
        ? "exceeded"
        : startedAt === null
          ? "waiting"
          : elapsed < 15 * MINUTE
            ? "estimating"
            : todayUsedPercent !== null && todayUsedPercent > expectedUsedPercent + tolerance
              ? "fast"
              : "good";
  return {
    status,
    dailyBudgetPercent,
    hourlyBudgetPercent: regularDailyBudgetPercent / pacingHours,
    catchUpPercent,
    catchUpRemainingPercent: Math.max(0, catchUpPercent - (todayUsedPercent ?? 0)),
    paceOverPercent,
    todayUsedPercent,
    todayBudgetUsedPercent:
      todayUsedPercent === null
        ? null
        : dailyBudgetPercent > 0
          ? (todayUsedPercent / dailyBudgetPercent) * 100
          : todayUsedPercent > 0
            ? 100
            : 0,
    todayRemainingPercent: Math.max(0, dailyBudgetPercent - (todayUsedPercent ?? 0)),
    todayBalancePercent: dailyBudgetPercent - (todayUsedPercent ?? 0),
    todayOverdrawPercent:
      todayUsedPercent === null ? null : Math.max(0, todayUsedPercent - dailyBudgetPercent),
    startedAt,
    workdayHours,
    partial,
  };
}

export function usagePaceBarSegments(
  window: ServerProviderUsageWindow,
  pace: Pick<
    NonNullable<ReturnType<typeof dailyUsagePace>>,
    "todayBalancePercent" | "catchUpRemainingPercent"
  >,
) {
  const remaining = betterT3RemainingPercent(window);
  const today = Math.min(remaining, Math.max(0, pace.todayBalancePercent));
  const catchUp = Math.min(today, Math.max(0, pace.catchUpRemainingPercent));
  const overdraw = Math.min(100 - remaining, Math.max(0, -pace.todayBalancePercent));
  return {
    reservedPercent: remaining - today,
    regularPercent: today - catchUp,
    catchUpPercent: catchUp,
    overdrawPercent: overdraw,
    widthPercent: remaining + overdraw,
  };
}

export function formatUsageResetAt(
  window: ServerProviderUsageWindow,
  locale: string,
): string | null {
  const resetsAt = resetMillis(window);
  if (resetsAt === null) return null;
  const date = new Intl.DateTimeFormat(locale, {
    weekday: "long",
    month: "long",
    day: "numeric",
  }).format(resetsAt);
  const time = new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit" }).format(
    resetsAt,
  );
  return `${date}, ${time}`;
}
