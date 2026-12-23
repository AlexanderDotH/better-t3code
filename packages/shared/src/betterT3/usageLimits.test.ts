import * as DateTime from "effect/DateTime";
import {
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  ServerProvider,
  UsageLimitSourceId,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  type LimitAccount,
  collectLimitAccounts,
  collectLimitPools,
  collectProviderUsageLimits,
  compactUsageWindow,
  displayLimitWindows,
  formatUsageResetAt,
  isUsageLimitsCommand,
  paceOf,
  remainingPercent,
} from "../usageLimits.ts";
import {
  collectLimitNotices,
  formatResetCountdown,
  formatResetsIn,
  limitsNotice,
} from "../usageLimitsCopy.ts";

const now = Date.parse("2026-09-03T12:00:00.000Z");

const window = {
  id: "five_hour",
  kind: "session",
  label: "Session",
  usedPercent: 40,
  windowDurationMins: 300,
  resetsAt: "2026-09-03T14:00:00.000Z",
} as const;

function provider(overrides: Partial<ServerProvider>): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make("codex"),
    driver: ProviderDriverKind.make("codex"),
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: "2026-09-03T11:00:00.000Z",
    models: [],
    slashCommands: [],
    skills: [],
    ...overrides,
  };
}

describe("pace", () => {
  it("has no pace without a reset or a duration", () => {
    expect(paceOf({ ...window, resetsAt: undefined }, now)).toBeNull();
    expect(paceOf({ ...window, windowDurationMins: undefined }, now)).toBeNull();
    expect(formatResetsIn({ ...window, resetsAt: undefined }, now)).toBeNull();
  });

  it("phrases the reset as a countdown", () => {
    expect(formatResetsIn(window, now)).toBe("resets in 2h 0m");
    expect(formatResetsIn({ ...window, resetsAt: "2026-09-06T15:30:00.000Z" }, now)).toBe(
      "resets in 3d 3h",
    );
    expect(formatResetsIn({ ...window, resetsAt: "2026-09-03T11:00:00.000Z" }, now)).toBe(
      "resets now",
    );
  });
});

describe("reset display", () => {
  it("formats a bare countdown, including expired and sub-minute windows", () => {
    for (const [resetsAt, expected] of [
      ["2026-09-03T14:00:00.000Z", "2h 0m"],
      ["2026-09-06T15:30:00.000Z", "3d 3h"],
      ["2026-09-03T12:00:30.000Z", "0m"],
      ["2026-09-03T11:00:00.000Z", "0m"],
      ["invalid", null],
      [undefined, null],
    ] as const) {
      expect(formatResetCountdown({ ...window, resetsAt }, now)).toBe(expected);
    }
  });

  it("localizes the weekday, date, and time in the client's timezone", () => {
    const localized = {
      ...window,
      resetsAt: DateTime.formatIso(
        DateTime.makeZonedUnsafe("2026-11-16T19:41:00Z", {
          timeZone: DateTime.zoneMakeLocal(),
          adjustForTimeZone: true,
        }),
      ),
    };
    expect(formatUsageResetAt(localized, "de-DE")).toBe("Montag, 16. November, 19:41");
    expect(formatUsageResetAt(localized, "en-US")).toBe("Monday, November 16, 7:41 PM");
    expect(formatUsageResetAt(localized, "fr-FR")).toBe("lundi 16 novembre, 19:41");
    expect(formatUsageResetAt({ ...window, resetsAt: "invalid" }, "de-DE")).toBeNull();
    expect(formatUsageResetAt({ ...window, resetsAt: undefined }, "en-US")).toBeNull();
  });
});

describe("pools", () => {
  const checkedAt = "2026-09-03T11:00:00.000Z";
  const source = {
    id: UsageLimitSourceId.make("hub"),
    kind: "cliproxy" as const,
    label: "hub",
    checkedAt,
  };
  const laptop = { entry: { target: { label: "Laptop" } } };

  it.each(["codex", "claudeAgent", "cursor", "grok", "opencode", "antigravity"])(
    "retains %s history when a hub supplies fresher quota, without crossing a reset",
    (driver) => {
      const codex = ProviderDriverKind.make(driver);
      const usageHistory = [{ at: checkedAt, usedPercent: 4, hasUsage: true }];
      const weekly = {
        ...window,
        kind: "weekly" as const,
        windowDurationMins: 10_080,
        usageHistorySource: driver === "codex" ? ("codex" as const) : ("observed" as const),
        usedPercent: 4,
      };
      const native = provider({
        driver: codex,
        auth: { status: "authenticated", email: "same@example.com" },
        usageLimits: { checkedAt, windows: [{ ...weekly, usageHistory }] },
      });
      const accounts = (resetsAt: string, usedPercent: number) =>
        collectLimitAccounts(
          new Map([
            [
              EnvironmentId.make("env-a"),
              {
                ...laptop,
                serverConfig: {
                  providers: [native],
                  usageLimitSources: [
                    {
                      ...source,
                      accounts: [
                        {
                          id: "same",
                          driver: codex,
                          email: "same@example.com",
                          usageLimits: {
                            checkedAt: "2026-09-03T11:30:00.000Z",
                            windows: [{ ...weekly, resetsAt, usedPercent }],
                          },
                        },
                      ],
                    },
                  ],
                },
              },
            ],
          ]),
        );
      expect(accounts(window.resetsAt, 5)[0]?.limits.windows[0]).toMatchObject({
        usedPercent: 5,
        usageHistory,
      });
      expect(accounts(window.resetsAt, 0)[0]?.limits.windows[0]?.usageHistory).toBeUndefined();
      expect(
        accounts("2026-09-10T14:00:00.000Z", 5)[0]?.limits.windows[0]?.usageHistory,
      ).toBeUndefined();
    },
  );

  it("uses the freshest hub credit and its environment even when the account is also native", () => {
    const native = provider({
      auth: { status: "authenticated", email: "same@example.com" },
      usageLimits: { checkedAt, windows: [window], resetCredits: { availableCount: 1 } },
    });
    const hubAccount = {
      id: "codex-same.json",
      driver: native.driver,
      email: "same@example.com",
      usageLimits: {
        checkedAt: "2026-09-03T11:30:00.000Z",
        windows: [window],
        resetCredits: { availableCount: 2, nextCreditId: "credit-2" },
      },
    };
    const input = new Map([
      [EnvironmentId.make("env-a"), { ...laptop, serverConfig: { providers: [native] } }],
      [
        EnvironmentId.make("env-b"),
        {
          ...laptop,
          serverConfig: {
            providers: [],
            usageLimitSources: [{ ...source, accounts: [hubAccount] }],
          },
        },
      ],
    ]);
    const [account] = collectLimitAccounts(input);
    expect(account?.limits.resetCredits?.availableCount).toBe(2);
    expect(account?.redeem).toEqual({
      environmentId: "env-b",
      input: { sourceId: "hub", accountId: "codex-same.json", creditId: "credit-2" },
    });
    hubAccount.usageLimits.resetCredits.availableCount = 0;
    expect(collectLimitAccounts(input)[0]?.limits.resetCredits?.availableCount).toBe(0);
  });

  it("names an environment once however many of its instances share the account", () => {
    const shared = provider({
      auth: { status: "authenticated", email: "same@example.com" },
      usageLimits: { checkedAt, windows: [window] },
    });
    const input = new Map([
      [
        EnvironmentId.make("env-a"),
        {
          ...laptop,
          serverConfig: {
            providers: [shared, { ...shared, instanceId: ProviderInstanceId.make("work") }],
          },
        },
      ],
    ]);
    expect(collectLimitAccounts(input)[0]?.environments).toEqual([
      { environmentId: "env-a", label: "Laptop" },
    ]);
  });
});

describe("pooled account columns", () => {
  const account = (key: string, windows: LimitAccount["limits"]["windows"]): LimitAccount => ({
    key,
    driver: ProviderDriverKind.make("claudeAgent"),
    displayName: key,
    email: undefined,
    plan: undefined,
    accentColor: undefined,
    environments: [],
    sourceLabel: "Hub",
    redeem: null,
    limits: { checkedAt: "2026-09-03T11:00:00.000Z", windows },
  });
  const keys = (pool: ReturnType<typeof collectLimitPools>[number]) =>
    pool.windows.map((row) =>
      row.columns.map((member) => (member.window ? member.account.key : null)),
    );

  it("sorts unknown resets last and breaks ties consistently", () => {
    const accounts = [
      account("z", [{ ...window, resetsAt: undefined }]),
      account("b", [window]),
      account("a", [window]),
      account("y", [{ ...window, resetsAt: "invalid" }]),
    ];
    expect(keys(collectLimitPools(accounts, now)[0]!)).toEqual([["a", "b", "y", "z"]]);
    expect(keys(collectLimitPools(accounts.toReversed(), now)[0]!)).toEqual([["a", "b", "y", "z"]]);
  });
});

describe("/usage-limits", () => {
  const limits = { checkedAt: "2026-09-03T11:00:00.000Z", windows: [window] };
  const selected = provider({
    usageLimits: limits,
    auth: { status: "authenticated", email: "same@example.com" },
  });
  const sources = [
    {
      id: UsageLimitSourceId.make("hub"),
      kind: "cliproxy" as const,
      label: "Accounts",
      origin: "http://hub:8317",
      checkedAt: limits.checkedAt,
      accounts: [
        {
          id: "duplicate",
          driver: selected.driver,
          email: "SAME@example.com",
          usageLimits: limits,
        },
        { id: "oss", driver: selected.driver, plan: "Codex OSS", usageLimits: limits },
        { id: "other-provider", driver: ProviderDriverKind.make("claude"), usageLimits: limits },
      ],
    },
  ];

  it("keeps accounts and custom instances separate, filtering by driver", () => {
    const report = collectProviderUsageLimits(
      selected.instanceId,
      [
        selected,
        provider({
          instanceId: ProviderInstanceId.make("codex-work"),
          displayName: "Work",
          usageLimits: { ...limits, resetCredits: { availableCount: 2 } },
        }),
        provider({
          driver: ProviderDriverKind.make("claude"),
          instanceId: ProviderInstanceId.make("claude"),
          usageLimits: limits,
        }),
      ],
      sources,
      now,
    );
    expect(report?.createdAt).toBe("2026-09-03T12:00:00.000Z");
    expect(report?.accounts.map((account) => account.id)).toEqual([
      "codex",
      "codex-work",
      "hub:oss",
    ]);
    expect(report?.accounts[0]).toMatchObject({
      instanceId: selected.instanceId,
      email: selected.auth.email,
    });
    expect(report?.accounts[1]).toMatchObject({
      displayName: "Work",
      limits: { resetCredits: { availableCount: 2 } },
    });
    expect(report?.accounts[2]).toMatchObject({
      label: "Accounts · oss",
      sourceLabel: "CLI Proxy",
      plan: "Codex OSS",
    });
    expect(report?.notices).toEqual([]);
  });
});

describe("limitsNotice", () => {
  it("explains empty bars and passes provider messages through", () => {
    const checkedAt = "2026-09-03T11:00:00.000Z";
    expect(limitsNotice({ checkedAt, windows: [window] })).toBeNull();
    expect(limitsNotice({ checkedAt, windows: [] })).toBe("No limits reported.");
    expect(limitsNotice({ checkedAt, windows: [], unavailable: { reason: "unsupported" } })).toBe(
      "This account has no subscription limits.",
    );
    expect(
      limitsNotice({
        checkedAt,
        windows: [],
        unavailable: { reason: "probeFailed", message: "Codex timed out." },
      }),
    ).toBe("Codex timed out.");
  });
});

describe("compact usage window", () => {
  const weekly = {
    ...window,
    id: "seven_day",
    kind: "weekly",
    label: "Weekly",
    windowDurationMins: 10_080,
  } as const;
  const monthly = { ...window, id: "monthly", kind: "monthly", label: "Monthly" } as const;
  const cursor = [
    { ...monthly, id: "apiPercentUsed", label: "Other Models" },
    { ...monthly, id: "totalPercentUsed", label: "Overall", usedPercent: 100 },
    { ...monthly, id: "autoPercentUsed", label: "Cursor Models" },
  ];
  it.each([
    ["Claude Max", "claudeAgent", [weekly, window], "five_hour"],
    ["Codex paid", "codex", [monthly, weekly, window], "five_hour"],
    ["Codex Free", "codex", [monthly], "monthly"],
    ["Cursor pools", "cursor", cursor, "autoPercentUsed"],
    ["weekly-only plan", "claudeAgent", [monthly, weekly], "seven_day"],
    ["Grok weekly", "grok", [weekly], "seven_day"],
    ["OpenCode session", "opencode", [monthly, weekly, window], "five_hour"],
    ["Antigravity quota", "antigravity", [{ ...monthly, kind: "other" }], "monthly"],
    ["exhausted weekly", "claudeAgent", [window, { ...weekly, usedPercent: 100 }], "seven_day"],
    ["exhausted monthly", "codex", [window, { ...monthly, usedPercent: 100 }], "monthly"],
    [
      "expired exhausted weekly",
      "codex",
      [window, { ...weekly, usedPercent: 100, resetsAt: "2026-09-03T11:00:00.000Z" }],
      "five_hour",
    ],
    [
      "exhausted weekly without reset",
      "codex",
      [window, { ...weekly, usedPercent: 100, resetsAt: undefined }],
      "seven_day",
    ],
    ["no reported windows", "codex", [], undefined],
  ] as const)("selects the limiting window for %s", (_name, driver, windows, expected) => {
    expect(compactUsageWindow({ driver: ProviderDriverKind.make(driver), windows }, now)?.id).toBe(
      expected,
    );
  });
});

describe("Cursor limit presentation", () => {
  const cursorAccount: LimitAccount = {
    key: "cursor",
    driver: ProviderDriverKind.make("cursor"),
    displayName: "Cursor",
    email: undefined,
    plan: undefined,
    accentColor: undefined,
    environments: [],
    sourceLabel: "Cursor",
    redeem: null,
    limits: {
      checkedAt: "2026-09-03T11:00:00.000Z",
      windows: [
        { id: "apiPercentUsed", kind: "monthly", label: "Other Models", usedPercent: 49 },
        { id: "autoPercentUsed", kind: "monthly", label: "Cursor Models", usedPercent: 9 },
        { id: "totalPercentUsed", kind: "monthly", label: "Overall", usedPercent: 15 },
      ],
    },
  };

  it("hides the combined percentage and orders the two pools", () => {
    const [pool] = collectLimitPools([cursorAccount], now);
    const display = displayLimitWindows(pool!);
    expect(display.map((window) => window.id)).toEqual(["autoPercentUsed", "apiPercentUsed"]);
  });

  it("uses the same two allowances for individual account rows without changing the reported data", () => {
    const original = [...cursorAccount.limits.windows];
    const displayed = displayLimitWindows({
      driver: cursorAccount.driver,
      windows: cursorAccount.limits.windows,
    });
    expect(displayed.map((window) => window.label)).toEqual(["Cursor Models", "Other Models"]);
    expect(cursorAccount.limits.windows).toEqual(original);
    expect(
      displayLimitWindows({ driver: ProviderDriverKind.make("codex"), windows: original }),
    ).toEqual(original);
  });

  it("keeps the combined percentage as a card if either allowance is missing", () => {
    const [pool] = collectLimitPools(
      [
        {
          ...cursorAccount,
          limits: {
            ...cursorAccount.limits,
            windows: cursorAccount.limits.windows.filter(
              (window) => window.id !== "apiPercentUsed",
            ),
          },
        },
      ],
      now,
    );
    const display = displayLimitWindows(pool!);
    expect(display.map((window) => window.id)).toEqual(["totalPercentUsed", "autoPercentUsed"]);
  });
});

describe("collectLimitNotices", () => {
  const checkedAt = "2026-09-03T11:00:00.000Z";
  const claude = ProviderDriverKind.make("claudeAgent");
  const laptop = { entry: { target: { label: "Laptop" } } };
  const hub = {
    id: UsageLimitSourceId.make("hub"),
    kind: "cliproxy" as const,
    label: "hub",
    checkedAt,
    accounts: [],
  };

  it("names failures and silence, skips unsupported accounts, and labels environments only when several", () => {
    const failed = provider({
      instanceId: ProviderInstanceId.make("claude"),
      driver: claude,
      displayName: "Claude Max",
      usageLimits: { checkedAt, windows: [], unavailable: { reason: "probeFailed" } },
    });
    const apiKey = provider({
      instanceId: ProviderInstanceId.make("api"),
      driver: claude,
      usageLimits: { checkedAt, windows: [], unavailable: { reason: "unsupported" } },
    });
    const silent = provider({ usageLimits: { checkedAt, windows: [] } });
    const one = new Map([
      [
        EnvironmentId.make("env-a"),
        {
          ...laptop,
          serverConfig: {
            providers: [failed, apiKey, silent],
            usageLimitSources: [
              hub,
              { ...hub, id: UsageLimitSourceId.make("down"), label: "down", error: "ECONNREFUSED" },
            ],
          },
        },
      ],
    ]);
    expect(collectLimitNotices(one)).toEqual([
      "Claude Max: Could not read limits.",
      "codex: No limits reported.",
      "hub: No accounts reported.",
      "down: ECONNREFUSED",
    ]);

    one.set(EnvironmentId.make("env-b"), {
      entry: { target: { label: "Desktop" } },
      serverConfig: { providers: [], usageLimitSources: [] },
    });
    expect(collectLimitNotices(one)[0]).toBe("Laptop · Claude Max: Could not read limits.");
  });
});

describe("remainingPercent", () => {
  it("inverts and clamps the reported usage", () => {
    expect(remainingPercent(window)).toBe(60);
    expect(remainingPercent({ ...window, usedPercent: 0 })).toBe(100);
    expect(remainingPercent({ ...window, usedPercent: 100 })).toBe(0);
    expect(remainingPercent({ ...window, usedPercent: 33.4 })).toBe(66.6);
    expect(remainingPercent({ ...window, usedPercent: 89, estimatedUsedPercent: 89.8 })).toBe(10.2);
  });
});

describe("isUsageLimitsCommand", () => {
  it("recognizes only the standalone local action", () => {
    expect(isUsageLimitsCommand("  /USAGE-LIMITS\n")).toBe(true);
    expect(isUsageLimitsCommand("/usage-limits explain")).toBe(false);
    expect(isUsageLimitsCommand("Explain /usage-limits")).toBe(false);
    expect(isUsageLimitsCommand("/usage")).toBe(false);
  });
});
