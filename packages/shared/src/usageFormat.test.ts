// @effect-diagnostics globalDate:off -- A fixed instant keeps calendar-window assertions deterministic.
import { describe, expect, it } from "vite-plus/test";
import {
  ProviderDriverKind,
  type ServerProviderUsageWindow,
  type UsageSource,
} from "@t3tools/contracts";

import {
  mobileRemainingLabel,
  mobileUsageHistory,
  mobileUsageColumns,
  mobileLimitWindows,
} from "./mobileUsage.ts";
import { collectLimitPools, dailyUsagePace, type LimitAccount } from "./usageLimits.ts";
import {
  formatMobileTokens,
  formatTokens,
  makeWindow,
  usageSourceMessages,
} from "./usageFormat.ts";

function malformedSource(count: number, overrides: Partial<UsageSource> = {}): UsageSource {
  return {
    fingerprint: {
      hostId: "demo-host",
      provider: "codex",
      resolvedHomePath: "/demo/codex",
      volumeId: "demo-volume",
    },
    status: "partial",
    scannedFiles: 1,
    skippedFiles: 0,
    malformedRecords: count,
    distinctSessions: 1,
    message: `${count} malformed or inconsistent usage record(s) were skipped; usage may be incomplete.`,
    ...overrides,
  };
}

describe("usage source messages", () => {
  it("combines different skipped-record counts into one warning", () => {
    const codex = malformedSource(1);
    const claude = malformedSource(11, {
      fingerprint: { ...codex.fingerprint, provider: "claude", resolvedHomePath: "/demo/claude" },
    });

    expect(usageSourceMessages([codex, claude])).toEqual([
      "12 malformed or inconsistent usage record(s) were skipped; usage may be incomplete.",
    ]);
  });
});

describe("token formatting", () => {
  it("uses the app language's decimal separator and keeps English unchanged", () => {
    expect([1_500, 1_250_000, 12_300, 999_999].map((n) => formatTokens(n))).toEqual([
      "1.50K",
      "1.25M",
      "12.3K",
      "1M",
    ]);
    expect([1_500, 1_250_000, 12_300, 999_999].map((n) => formatTokens(n, "de"))).toEqual([
      "1,50K",
      "1,25M",
      "12,3K",
      "1M",
    ]);
  });
});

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

describe("hourly usage formatting", () => {
  it("builds an exact minute-aligned 24-hour request", () => {
    const window = makeWindow(1, new Date("2026-08-11T12:37:42.123Z"), "hour");

    expect(window.resolution).toBe("hour");
    expect(window.sinceTime).toBe("2026-08-10T12:37:00.000Z");
    expect(window.untilTime).toBe("2026-08-11T12:37:00.000Z");
  });
});
