import { ProviderDriverKind, type ServerProviderUsageWindow } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  mobileLimitWindows,
  mobileRemainingLabel,
  mobileUsageColumns,
  mobileUsageHistory,
} from "../mobileUsage.ts";
import { formatMobileTokens, formatTokens } from "../usageFormat.ts";
import { type LimitAccount, collectLimitPools, dailyUsagePace } from "../usageLimits.ts";

describe("mobile usage", () => {
  it("uses localized units only on mobile and chooses the unit after rounding", () => {
    expect(formatMobileTokens(19_900_000_000, "de-AT")).toBe("19,9 Mrd.");
    expect(formatMobileTokens(999_999, "de")).toBe("1 Mio.");
    expect(formatMobileTokens(19_900_000_000, "en")).toBe("19.9B");
    expect(formatTokens(19_900_000_000, "de")).toBe("19,9B");
    expect(mobileUsageColumns(900, 1)).toBe(3);
    expect(mobileUsageColumns(900, 1.6)).toBe(2);
    expect(mobileUsageColumns(360, 1.5)).toBe(1);
  });

  it("keeps unavailable data separate from measured zero and includes every account", () => {
    const at = "2026-09-03T11:00:00.000Z";
    const now = Date.parse(at);
    const weekly: ServerProviderUsageWindow = {
      id: "seven_day",
      kind: "weekly",
      label: "Weekly",
      windowDurationMins: 10_080,
      usedPercent: 0,
      resetsAt: "2026-09-09T12:00:00.000Z",
    };
    const observed = { ...weekly, usageHistory: [{ at, usedPercent: 0 }] };
    expect(dailyUsagePace(weekly, now, 8)?.todayUsedPercent).toBeNull();
    expect(dailyUsagePace(observed, now, 8)?.todayUsedPercent).toBe(0);
    expect(mobileUsageHistory(weekly, "de")).toEqual([]);
    expect(mobileUsageHistory(observed, "de")[0]?.used).toBe("0");
    const account = (key: string, window: ServerProviderUsageWindow): LimitAccount => ({
      key,
      driver: ProviderDriverKind.make("claudeAgent"),
      displayName: null,
      email: undefined,
      plan: undefined,
      accentColor: undefined,
      redeem: null,
      environments: [],
      sourceLabel: null,
      limits: {
        checkedAt: at,
        windows: [window, { ...weekly, id: "seven_day_fable", label: "Weekly · Fable" }],
      },
    });
    const [pool] = collectLimitPools(
      [
        account("first", observed),
        account("second", { ...weekly, usedPercent: 99, estimatedUsedPercent: 99.2 }),
      ],
      now,
    );
    const summary = mobileLimitWindows(pool!, false);
    expect(summary.map((window) => window.id)).toEqual(["seven_day"]);
    expect(summary[0]?.members).toHaveLength(2);
    expect(mobileRemainingLabel(summary[0]!, "de")).toBe("≈50,4");
    expect(mobileLimitWindows(pool!, true)).toHaveLength(2);
  });
});
