import type { ServerProviderUsageWindow } from "@t3tools/contracts";

import {
  displayLimitWindows,
  type LimitPool,
  type LimitPoolWindow,
  remainingPercent,
} from "./usageLimits.ts";

export function mobileUsageColumns(contentWidth: number, fontScale: number) {
  const available = contentWidth / Math.max(1, fontScale);
  return available >= 1200 ? 6 : available >= 600 ? 3 : available >= 336 ? 2 : 1;
}

// Do not replace a plan-wide limit with an allowance that only applies to one model.
export function mobileLimitWindows(pool: LimitPool, expanded: boolean) {
  const windows = displayLimitWindows(pool);
  if (expanded) return windows;
  const summary = windows.filter(
    ({ members, id }) =>
      !members.some(({ window }) => window.modelIds?.length || window.providerIds?.length) &&
      !(pool.driver === "claudeAgent" && id.startsWith("seven_day_")),
  );
  return summary.length > 0 ? summary : windows.slice(0, 1);
}

export function mobileRemainingLabel(
  window: ServerProviderUsageWindow | LimitPoolWindow,
  locale: string,
) {
  const estimated =
    "members" in window
      ? window.members.some((member) => member.window.estimatedUsedPercent !== undefined)
      : window.estimatedUsedPercent !== undefined;
  const value = "members" in window ? window.remainingPercent : remainingPercent(window);
  return (estimated ? "≈" : "") + mobileUsageNumber(value, locale);
}

const numberFormatters = new Map<string, Intl.NumberFormat>();
export function mobileUsageNumber(value: number, locale: string) {
  let formatter = numberFormatters.get(locale);
  if (!formatter) {
    formatter = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
    numberFormatters.set(locale, formatter);
  }
  return formatter.format(value);
}

export function mobileUsageHistory(window: ServerProviderUsageWindow, locale: string) {
  if (!window.usageHistory?.length) return [];
  const dates = new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
  return window.usageHistory
    .slice(-5)
    .reverse()
    .map((sample) => ({
      key: sample.at,
      at: dates.format(Date.parse(sample.at)),
      used: mobileUsageNumber(sample.usedPercent, locale),
    }));
}
