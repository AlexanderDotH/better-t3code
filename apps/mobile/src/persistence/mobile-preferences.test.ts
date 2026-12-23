import { ProviderInstanceId } from "@t3tools/contracts";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { vi } from "vite-plus/test";

vi.mock("react-native", () => ({ Platform: { OS: "ios" } }));
vi.mock("expo-secure-store", () => ({
  deleteItemAsync: vi.fn(),
  getItemAsync: vi.fn(),
  setItemAsync: vi.fn(),
}));

import {
  finalizeMobilePreferencesMigration,
  MOBILE_CLIENT_PREFERENCE_DEFAULTS,
  make,
  mergeMobilePreferencesPatch,
  resolveMobileSidebarSettlingPreferences,
  sanitizeMobilePreferences,
} from "./mobile-preferences";
import { MobileDatabase } from "./mobile-database";
import { MobileSecureStorage } from "./mobile-secure-storage";
import { resolveMobileThreadListLayout } from "../features/settings/appearance/threadListAppearance";

const MOBILE_BETTER_T3_MIRROR_CASES = [
  ["experimentalFetch", "agent.fetch"],
  ["experimentalParallelPlanImplementation", "agent.parallelPlanImplementation"],
  ["improvePromptBeforeSend", "agent.promptImprovement"],
  ["planModeEnabled", "agent.planMode"],
  ["legacyThreadListEnabled", "chat.classicSidebar"],
] as const;

function makeMemoryPreferenceDependencies() {
  let storedPreferences: Option.Option<{ readonly payload: string; readonly updatedAt: number }> =
    Option.none();
  const secureValues = new Map<string, string>();
  const database = MobileDatabase.of({
    loadCache: () => Effect.succeedNone,
    listCache: () => Effect.succeed([]),
    loadEnvironmentCacheUpdatedAt: () => Effect.succeedNone,
    saveCache: () => Effect.void,
    removeCache: () => Effect.void,
    clearCacheKind: () => Effect.void,
    clearEnvironmentCache: () => Effect.void,
    clearAllCaches: Effect.void,
    inspectCaches: Effect.succeed([]),
    loadPreferencesJson: Effect.sync(() => storedPreferences),
    savePreferencesJson: (payload, updatedAt) =>
      Effect.sync(() => {
        storedPreferences = Option.some({ payload, updatedAt });
      }),
  });
  const secureStorage = MobileSecureStorage.of({
    getItem: (key) => Effect.succeed(secureValues.get(key) ?? null),
    setItem: (key, value) =>
      Effect.sync(() => {
        secureValues.set(key, value);
      }),
    removeItem: (key) =>
      Effect.sync(() => {
        secureValues.delete(key);
      }),
  });
  return { database, secureStorage };
}

describe("sanitizeMobilePreferences", () => {
  it("initializes the upstream language from the persisted fork choice without overriding a new selection", () => {
    const stored = sanitizeMobilePreferences({
      interfaceLocaleSyncRecordV1: {
        version: 1,
        preference: "fr",
        updatedAt: 1,
        updateId: "device:locale",
      },
      planModeEnabled: true,
      pullRequestHideViewedFiles: true,
    });
    expect(finalizeMobilePreferencesMigration(stored, "existing-install-migration")).toMatchObject({
      language: "fr",
      pullRequestHideViewedFiles: true,
      betterT3Device: { flags: { "agent.planMode": true } },
    });
    expect(
      finalizeMobilePreferencesMigration(
        { ...stored, language: "ja" },
        "existing-install-migration",
      ).language,
    ).toBe("ja");
  });

  it.each([
    [undefined, false],
    [true, true],
    [false, false],
    ["true", false],
    ["false", false],
    [1, false],
    [null, false],
  ])("keeps Android background connections opt-in for stored value %s", (stored, expected) => {
    const preferences = sanitizeMobilePreferences({
      androidBackgroundConnectionEnabled: stored,
    } as never);
    expect(
      preferences.androidBackgroundConnectionEnabled ??
        MOBILE_CLIENT_PREFERENCE_DEFAULTS.androidBackgroundConnectionEnabled,
    ).toBe(expected);
    if (typeof stored !== "boolean")
      expect(preferences).not.toHaveProperty("androidBackgroundConnectionEnabled");
  });

  it("keeps valid load-balancing weights and rejects invalid persisted choices", () => {
    expect(
      sanitizeMobilePreferences({
        loadBalancingEnabled: true,
        loadBalancingWeights: { first: 100, second: 0, third: 25 },
      }),
    ).toMatchObject({
      loadBalancingEnabled: true,
      loadBalancingWeights: { first: 100, second: 0, third: 25 },
    });
    expect(
      sanitizeMobilePreferences({
        loadBalancingWeights: {
          valid: 50,
          negative: -1,
          tooHigh: 101,
          fraction: 0.5,
          invalid: "100",
          " ": 50,
        },
      } as never).loadBalancingWeights,
    ).toEqual({ valid: 50 });
    expect(
      sanitizeMobilePreferences({
        loadBalancingEnabled: "true",
        loadBalancingWeights: [],
      } as never),
    ).not.toHaveProperty("loadBalancingEnabled");
  });
  it("rejects malformed checklist expansion preferences", () => {
    expect(sanitizeMobilePreferences({})).not.toHaveProperty("deepPlanChecklistExpandedByThread");
    for (const value of [null, [], "expanded", { thread: "false" }]) {
      expect(
        sanitizeMobilePreferences({ deepPlanChecklistExpandedByThread: value } as never),
      ).not.toHaveProperty("deepPlanChecklistExpandedByThread");
    }
  });

  it.effect("retains expanded and collapsed checklists after reloads and unrelated edits", () => {
    const dependencies = makeMemoryPreferenceDependencies();
    const firstKey = "local\u0000first";
    const secondKey = "remote\u0000second";
    return Effect.gen(function* () {
      const firstLaunch = yield* make();
      yield* firstLaunch.savePatch({
        deepPlanChecklistExpandedByThread: { [firstKey]: false, [secondKey]: true },
      });
      yield* firstLaunch.savePatch({ baseFontSize: 19 });

      const secondLaunch = yield* make();
      expect((yield* secondLaunch.load).deepPlanChecklistExpandedByThread).toEqual({
        [firstKey]: false,
        [secondKey]: true,
      });
      yield* secondLaunch.update((current) => ({
        deepPlanChecklistExpandedByThread: {
          ...current.deepPlanChecklistExpandedByThread,
          [firstKey]: true,
        },
      }));
      const thirdLaunch = yield* make();
      expect((yield* thirdLaunch.load).deepPlanChecklistExpandedByThread).toEqual({
        [firstKey]: true,
        [secondKey]: true,
      });
      expect((yield* thirdLaunch.load).baseFontSize).toBe(19);
    }).pipe(
      Effect.provideService(MobileDatabase, dependencies.database),
      Effect.provideService(MobileSecureStorage, dependencies.secureStorage),
    );
  });

  it("keeps only project keys in the open settled groups", () => {
    expect(sanitizeMobilePreferences({})).not.toHaveProperty("openSettledProjectGroups");
    expect(
      sanitizeMobilePreferences({ openSettledProjectGroups: "alpha" } as never),
    ).not.toHaveProperty("openSettledProjectGroups");
    expect(
      sanitizeMobilePreferences({ openSettledProjectGroups: ["alpha", null, "beta"] } as never)
        .openSettledProjectGroups,
    ).toEqual(["alpha", "beta"]);
  });

  it.effect("retains open settled groups across device reloads and unrelated patches", () => {
    const dependencies = makeMemoryPreferenceDependencies();
    return Effect.gen(function* () {
      const firstLaunch = yield* make();
      yield* firstLaunch.savePatch({
        openSettledProjectGroups: ["alpha", "beta"],
      });
      yield* firstLaunch.savePatch({ baseFontSize: 19 });

      const secondLaunch = yield* make();
      expect((yield* secondLaunch.load).openSettledProjectGroups).toEqual(["alpha", "beta"]);
      yield* secondLaunch.savePatch({ openSettledProjectGroups: [] });

      const thirdLaunch = yield* make();
      expect((yield* thirdLaunch.load).openSettledProjectGroups).toEqual([]);
      expect((yield* thirdLaunch.load).baseFontSize).toBe(19);
    }).pipe(
      Effect.provideService(MobileDatabase, dependencies.database),
      Effect.provideService(MobileSecureStorage, dependencies.secureStorage),
    );
  });

  it.effect(
    "keeps response details opt-in and retains the choice after unrelated edits and reload",
    () => {
      const dependencies = makeMemoryPreferenceDependencies();
      return Effect.gen(function* () {
        const first = yield* make();
        expect((yield* first.load).responseMetricsEnabled ?? false).toBe(false);
        yield* first.savePatch({ responseMetricsEnabled: true });
        yield* first.savePatch({ baseFontSize: 20 });
        const second = yield* make();
        expect((yield* second.load).responseMetricsEnabled).toBe(true);
        yield* second.savePatch({ responseMetricsEnabled: false });
        const third = yield* make();
        expect((yield* third.load).responseMetricsEnabled).toBe(false);
        expect(
          sanitizeMobilePreferences({ responseMetricsEnabled: "true" } as never),
        ).not.toHaveProperty("responseMetricsEnabled");
      }).pipe(
        Effect.provideService(MobileDatabase, dependencies.database),
        Effect.provideService(MobileSecureStorage, dependencies.secureStorage),
      );
    },
  );

  it("defaults context usage to visible while preserving explicit visibility preferences", () => {
    expect(sanitizeMobilePreferences({}).contextWindowMeterEnabled ?? true).toBe(true);
    for (const contextWindowMeterEnabled of [true, false]) {
      expect(sanitizeMobilePreferences({ contextWindowMeterEnabled })).toEqual({
        contextWindowMeterEnabled,
      });
    }
    expect(
      sanitizeMobilePreferences({ contextWindowMeterEnabled: "false" } as never),
    ).not.toHaveProperty("contextWindowMeterEnabled");
  });

  it.effect("retains context visibility across preference patches and app reloads", () => {
    const dependencies = makeMemoryPreferenceDependencies();
    return Effect.gen(function* () {
      yield* dependencies.database.savePreferencesJson(JSON.stringify({ baseFontSize: 18 }), 1);
      const firstLaunch = yield* make();
      expect((yield* firstLaunch.load).contextWindowMeterEnabled ?? true).toBe(true);
      yield* firstLaunch.savePatch({ contextWindowMeterEnabled: false });

      const secondLaunch = yield* make();
      expect((yield* secondLaunch.load).contextWindowMeterEnabled).toBe(false);
      const afterUnrelatedPatch = yield* secondLaunch.savePatch({ baseFontSize: 20 });
      expect(afterUnrelatedPatch.contextWindowMeterEnabled).toBe(false);

      const thirdLaunch = yield* make();
      expect((yield* thirdLaunch.load).contextWindowMeterEnabled).toBe(false);
      yield* thirdLaunch.update(() => ({ contextWindowMeterEnabled: true }));

      const fourthLaunch = yield* make();
      const restored = yield* fourthLaunch.load;
      expect(restored.contextWindowMeterEnabled).toBe(true);
      expect(restored.baseFontSize).toBe(20);
    }).pipe(
      Effect.provideService(MobileDatabase, dependencies.database),
      Effect.provideService(MobileSecureStorage, dependencies.secureStorage),
    );
  });

  it("preserves pacing preferences and drops invalid workday lengths", () => {
    expect(
      sanitizeMobilePreferences({ usagePacingEnabled: false, usagePacingWorkdayHours: 24 }),
    ).toEqual({ usagePacingEnabled: false, usagePacingWorkdayHours: 24 });
    expect(sanitizeMobilePreferences({ usagePacingWorkdayHours: 12 } as never)).toEqual({});
  });

  it("uses disabled clean-install Better T3 defaults only when no preference store exists", () => {
    expect(finalizeMobilePreferencesMigration({}, "clean-install").betterT3Device).toEqual({
      version: 1,
      initialization: "clean-install",
      flags: {},
    });
    expect(
      finalizeMobilePreferencesMigration({}, "existing-install-migration").betterT3Device,
    ).toEqual({
      version: 1,
      initialization: "existing-install-migration",
      flags: {},
    });
  });

  it("keeps explicit Better T3 flags unchanged and drops malformed settings", () => {
    const explicit = {
      version: 1 as const,
      initialization: "clean-install" as const,
      flags: { "agent.fetch": true, "knowledge.graph": false },
    };
    expect(sanitizeMobilePreferences({ betterT3Device: explicit })).toEqual({
      betterT3Device: explicit,
    });
    expect(
      sanitizeMobilePreferences({
        betterT3Device: { version: 2, initialization: "legacy", flags: [] },
      } as never),
    ).toEqual({});
  });

  it("seeds missing flags from explicit legacy preferences without overriding V1", () => {
    expect(
      finalizeMobilePreferencesMigration(
        {
          experimentalFetch: true,
          experimentalParallelPlanImplementation: false,
          planModeEnabled: true,
          legacyThreadListEnabled: true,
        },
        "existing-install-migration",
      ).betterT3Device.flags,
    ).toEqual({
      "agent.fetch": true,
      "agent.parallelPlanImplementation": false,
      "agent.planMode": true,
      "chat.classicSidebar": true,
    });

    expect(
      finalizeMobilePreferencesMigration(
        {
          betterT3Device: {
            version: 1,
            initialization: "clean-install",
            flags: { "agent.fetch": false, "chat.classicSidebar": false },
          },
          experimentalFetch: true,
          legacyThreadListEnabled: true,
          planModeEnabled: true,
        },
        "existing-install-migration",
      ).betterT3Device,
    ).toEqual({
      version: 1,
      initialization: "clean-install",
      flags: {
        "agent.fetch": false,
        "chat.classicSidebar": false,
        "agent.planMode": true,
      },
    });
  });

  it.each(MOBILE_BETTER_T3_MIRROR_CASES)(
    "repairs %s legacy writes into the %s V1 flag",
    (legacyKey, featureId) => {
      const current = finalizeMobilePreferencesMigration({}, "clean-install");
      const next = mergeMobilePreferencesPatch(current, { [legacyKey]: true });

      expect(next[legacyKey]).toBe(true);
      expect(next.betterT3Device.flags[featureId]).toBe(true);
    },
  );

  it.each(MOBILE_BETTER_T3_MIRROR_CASES)(
    "mirrors explicit %s V1 writes back to %s for older bundles",
    (legacyKey, featureId) => {
      const current = finalizeMobilePreferencesMigration({}, "clean-install");
      const next = mergeMobilePreferencesPatch(current, {
        betterT3Device: {
          ...current.betterT3Device,
          flags: { ...current.betterT3Device.flags, [featureId]: true },
        },
      });

      expect(next.betterT3Device.flags[featureId]).toBe(true);
      expect(next[legacyKey]).toBe(true);
    },
  );

  it.each(MOBILE_BETTER_T3_MIRROR_CASES)(
    "lets an explicit Mobile V1 flag win over a conflicting %s value for %s",
    (legacyKey, featureId) => {
      const current = finalizeMobilePreferencesMigration({}, "clean-install");
      const next = mergeMobilePreferencesPatch(current, {
        [legacyKey]: true,
        betterT3Device: {
          ...current.betterT3Device,
          flags: { [featureId]: false },
        },
      });

      expect(next[legacyKey]).toBe(false);
      expect(next.betterT3Device.flags[featureId]).toBe(false);
    },
  );

  it("keeps sequential Classic writes consistent for Mobile's actual layout consumer", () => {
    const current = finalizeMobilePreferencesMigration({}, "clean-install");
    const oldPageWrite = mergeMobilePreferencesPatch(current, {
      legacyThreadListEnabled: true,
    });
    expect(resolveMobileThreadListLayout(oldPageWrite.legacyThreadListEnabled)).toBe("classic");
    expect(oldPageWrite.betterT3Device.flags["chat.classicSidebar"]).toBe(true);

    const newPageWrite = mergeMobilePreferencesPatch(oldPageWrite, {
      betterT3Device: {
        ...oldPageWrite.betterT3Device,
        flags: { ...oldPageWrite.betterT3Device.flags, "chat.classicSidebar": false },
      },
    });
    expect(resolveMobileThreadListLayout(newPageWrite.legacyThreadListEnabled)).toBe("current");
    expect(newPageWrite.betterT3Device.flags["chat.classicSidebar"]).toBe(false);

    const mixedVersionWrite = mergeMobilePreferencesPatch(newPageWrite, {
      legacyThreadListEnabled: true,
      betterT3Device: {
        ...newPageWrite.betterT3Device,
        flags: { ...newPageWrite.betterT3Device.flags, "chat.classicSidebar": false },
      },
    });
    expect(resolveMobileThreadListLayout(mixedVersionWrite.legacyThreadListEnabled)).toBe(
      "current",
    );
    expect(mixedVersionWrite.betterT3Device.flags["chat.classicSidebar"]).toBe(false);

    const oldPageWriteAgain = mergeMobilePreferencesPatch(mixedVersionWrite, {
      legacyThreadListEnabled: true,
    });
    expect(resolveMobileThreadListLayout(oldPageWriteAgain.legacyThreadListEnabled)).toBe(
      "classic",
    );
    expect(oldPageWriteAgain.betterT3Device.flags["chat.classicSidebar"]).toBe(true);
  });

  it.effect("restores usage-widget visibility after restart and persists dismissal", () => {
    const dependencies = makeMemoryPreferenceDependencies();
    return Effect.gen(function* () {
      const firstLaunch = yield* make();
      expect((yield* firstLaunch.load).composerUsageLimitsVisible === true).toBe(false);
      yield* firstLaunch.savePatch({ composerUsageLimitsVisible: true, baseFontSize: 18 });

      const secondLaunch = yield* make();
      const restored = yield* secondLaunch.load;
      expect(restored.composerUsageLimitsVisible).toBe(true);
      expect(restored.baseFontSize).toBe(18);
      yield* secondLaunch.savePatch({ composerUsageLimitsVisible: false });

      const thirdLaunch = yield* make();
      const dismissed = yield* thirdLaunch.load;
      expect(dismissed.composerUsageLimitsVisible).toBe(false);
      expect(dismissed.baseFontSize).toBe(18);
    }).pipe(
      Effect.provideService(MobileDatabase, dependencies.database),
      Effect.provideService(MobileSecureStorage, dependencies.secureStorage),
    );
  });

  it.effect("retains reply presentation across reloads and unrelated patches", () => {
    const dependencies = makeMemoryPreferenceDependencies();
    return Effect.gen(function* () {
      const store = yield* make();
      expect((yield* store.load).replyPresentation).toBeUndefined();
      yield* store.savePatch({ replyPresentation: "side-chat" });
      yield* store.savePatch({ baseFontSize: 18 });

      const reloaded = yield* make();
      expect(yield* reloaded.load).toMatchObject({
        replyPresentation: "side-chat",
        baseFontSize: 18,
      });
      yield* reloaded.savePatch({ replyPresentation: "inline" });
      const reloadedAgain = yield* make();
      expect((yield* reloadedAgain.load).replyPresentation).toBe("inline");
    }).pipe(
      Effect.provideService(MobileDatabase, dependencies.database),
      Effect.provideService(MobileSecureStorage, dependencies.secureStorage),
    );
  });

  it.effect("does not enable the widget from a malformed saved visibility value", () => {
    const dependencies = makeMemoryPreferenceDependencies();
    return Effect.gen(function* () {
      yield* dependencies.database.savePreferencesJson(
        JSON.stringify({ composerUsageLimitsVisible: "true", baseFontSize: 18 }),
        1_787_169_600_000,
      );
      const store = yield* make();
      const restored = yield* store.load;
      expect(restored.composerUsageLimitsVisible === true).toBe(false);
      expect(restored.baseFontSize).toBe(18);
    }).pipe(
      Effect.provideService(MobileDatabase, dependencies.database),
      Effect.provideService(MobileSecureStorage, dependencies.secureStorage),
    );
  });

  it.effect("applies the mirror repair through sequential savePatch calls", () => {
    const dependencies = makeMemoryPreferenceDependencies();
    return Effect.gen(function* () {
      const store = yield* make();
      const oldPageWrite = yield* store.savePatch({ legacyThreadListEnabled: true });
      expect(resolveMobileThreadListLayout(oldPageWrite.legacyThreadListEnabled)).toBe("classic");
      expect(oldPageWrite.betterT3Device?.flags["chat.classicSidebar"]).toBe(true);

      const newPageWrite = yield* store.savePatch({
        betterT3Device: {
          ...oldPageWrite.betterT3Device!,
          flags: {
            ...oldPageWrite.betterT3Device?.flags,
            "chat.classicSidebar": false,
          },
        },
      });
      expect(resolveMobileThreadListLayout(newPageWrite.legacyThreadListEnabled)).toBe("current");
      expect(newPageWrite.betterT3Device?.flags["chat.classicSidebar"]).toBe(false);
    }).pipe(
      Effect.provideService(MobileDatabase, dependencies.database),
      Effect.provideService(MobileSecureStorage, dependencies.secureStorage),
    );
  });

  it("persists the versioned French locale record while keeping the legacy mirror", () => {
    expect(
      sanitizeMobilePreferences({
        interfaceLocaleSyncRecordV1: {
          version: 1,
          preference: "fr",
          updatedAt: 1_787_178_400_000,
          updateId: "mobile-device:locale-fr",
        },
        interfaceLanguageSyncRecord: {
          preference: "de",
          updatedAt: 1_787_178_300_000,
          updateId: "mobile-device:legacy-de",
        },
      }),
    ).toEqual({
      interfaceLocaleSyncRecordV1: {
        version: 1,
        preference: "fr",
        updatedAt: 1_787_178_400_000,
        updateId: "mobile-device:locale-fr",
      },
      interfaceLanguageSyncRecord: {
        preference: "de",
        updatedAt: 1_787_178_300_000,
        updateId: "mobile-device:legacy-de",
      },
    });
  });

  it("deduplicates valid instance-scoped model favorites and drops malformed entries", () => {
    expect(
      sanitizeMobilePreferences({
        modelFavorites: [
          { provider: ProviderInstanceId.make("openrouter"), model: "openai/gpt-5.5" },
          { provider: ProviderInstanceId.make("openrouter"), model: "openai/gpt-5.5" },
          {
            provider: ProviderInstanceId.make("openrouter_work"),
            model: "anthropic/claude-sonnet",
          },
          { provider: "", model: "bad" },
          { provider: ProviderInstanceId.make("openrouter"), model: "" },
        ],
      }),
    ).toEqual({
      modelFavorites: [
        { provider: ProviderInstanceId.make("openrouter"), model: "openai/gpt-5.5" },
        { provider: "openrouter_work", model: "anthropic/claude-sonnet" },
      ],
    });
  });

  it("persists the device-local agent workflow preferences", () => {
    expect(
      sanitizeMobilePreferences({
        experimentalFetch: true,
        experimentalParallelPlanImplementation: true,
        improvePromptBeforeSend: true,
        voiceInputOutputLanguage: "english",
        olderProjectsExpanded: true,
      }),
    ).toEqual({
      experimentalFetch: true,
      experimentalParallelPlanImplementation: true,
      improvePromptBeforeSend: true,
      voiceInputOutputLanguage: "english",
      olderProjectsExpanded: true,
    });
  });

  it.each(["created_at", "manual"] as const)(
    "persists valid Better T3 sorting and settling controls with %s project order",
    (sidebarProjectSortOrder) => {
      expect(
        sanitizeMobilePreferences({
          sidebarProjectSortOrder,
          sidebarThreadSortOrder: "updated_at",
          sidebarAutoSettleAfterDays: null,
          sidebarAutoSettleOnMerge: false,
        }),
      ).toEqual({
        sidebarProjectSortOrder,
        sidebarThreadSortOrder: "updated_at",
        sidebarAutoSettleAfterDays: null,
        sidebarAutoSettleOnMerge: false,
      });
    },
  );

  it("drops malformed Better T3 sorting and settling controls", () => {
    expect(
      sanitizeMobilePreferences({
        sidebarProjectSortOrder: "invalid",
        sidebarThreadSortOrder: "manual",
        sidebarAutoSettleAfterDays: 0,
        sidebarAutoSettleOnMerge: "yes",
      } as never),
    ).toEqual({});
    expect(
      sanitizeMobilePreferences({
        sidebarAutoSettleAfterDays: 90,
      }),
    ).toEqual({ sidebarAutoSettleAfterDays: 90 });
  });

  it("keeps explicit Better T3 settling values and uses the upstream default when unset", () => {
    expect(resolveMobileSidebarSettlingPreferences(undefined)).toEqual({
      afterDays: 7,
      onMerge: true,
    });
    expect(resolveMobileSidebarSettlingPreferences({ autoSettleOnMerge: false })).toEqual({
      afterDays: 7,
      onMerge: false,
    });
    expect(resolveMobileSidebarSettlingPreferences({ sidebarAutoSettleAfterDays: 3 })).toEqual({
      afterDays: 3,
      onMerge: true,
    });
    expect(
      resolveMobileSidebarSettlingPreferences({
        autoSettleOnMerge: true,
        sidebarAutoSettleAfterDays: null,
        sidebarAutoSettleOnMerge: false,
      }),
    ).toEqual({ afterDays: null, onMerge: false });
  });

  it("keeps valid web-parity client preferences and drops malformed ones", () => {
    const valid = {
      confirmThreadDelete: false,
      timestampFormat: "24-hour",
      appearanceContrast: 120,
      fontFamilyCode: "JetBrains Mono",
      effortDisplay: "bars",
      diffColorScheme: "blue-orange",
      browserSearchEngine: "custom",
      browserCustomSearchUrl: "https://search.example/?q=%s",
      boringThreadListMultilineRows: true,
      sidebarHiddenProjects: ["environment-1:project-1"],
    } as const;
    expect(sanitizeMobilePreferences(valid)).toEqual(valid);
    expect(
      sanitizeMobilePreferences({
        confirmThreadDelete: "no",
        timestampFormat: "military",
        appearanceContrast: 1000,
        fontFamilyCode: 4,
        effortDisplay: "stars",
        diffColorScheme: "purple",
        browserSearchEngine: "invalid",
        browserCustomSearchUrl: 42,
        sidebarHiddenProjects: "environment-1:project-1",
      } as unknown as Parameters<typeof sanitizeMobilePreferences>[0]),
    ).toEqual({});
  });

  it("drops malformed workflow preferences from untrusted storage", () => {
    expect(
      sanitizeMobilePreferences({
        experimentalFetch: "yes",
        experimentalParallelPlanImplementation: "yes",
        improvePromptBeforeSend: 1,
        voiceInputOutputLanguage: "german",
        olderProjectsExpanded: "yes",
      } as unknown as {
        experimentalFetch: boolean;
        experimentalParallelPlanImplementation: boolean;
        improvePromptBeforeSend: boolean;
        voiceInputOutputLanguage: "native" | "english";
        olderProjectsExpanded: boolean;
      }),
    ).toEqual({});
  });

  it("keeps a valid project thread preview sync record and migration marker", () => {
    expect(
      sanitizeMobilePreferences({
        projectThreadPreviewSyncRecord: {
          count: 6,
          updatedAt: 1_787_178_400_000,
          updateId: "mobile-device:preview-6",
        },
        projectThreadPreviewMigrationVersion: 1,
      }),
    ).toEqual({
      projectThreadPreviewSyncRecord: {
        count: 6,
        updatedAt: 1_787_178_400_000,
        updateId: "mobile-device:preview-6",
      },
      projectThreadPreviewMigrationVersion: 1,
    });
  });

  it.each([
    { count: 0, updatedAt: 1_787_178_400_000, updateId: "too-small" },
    { count: 16, updatedAt: 1_787_178_400_000, updateId: "too-large" },
    { count: 3, updatedAt: -1, updateId: "negative-time" },
    { count: 3, updatedAt: 1.5, updateId: "fractional-time" },
    { count: 3, updatedAt: 1_787_178_400_000, updateId: "   " },
  ])("drops an invalid cached project thread preview record: %o", (record) => {
    expect(
      sanitizeMobilePreferences({
        projectThreadPreviewSyncRecord: record,
        projectThreadPreviewMigrationVersion: 1,
      } as never),
    ).toEqual({ projectThreadPreviewMigrationVersion: 1 });
  });

  it("drops unsupported project thread preview migration markers", () => {
    expect(
      sanitizeMobilePreferences({
        projectThreadPreviewMigrationVersion: 2,
      } as never),
    ).toEqual({});
  });

  it("keeps a valid chat visual mode sync record", () => {
    expect(
      sanitizeMobilePreferences({
        chatVisualModeSyncRecord: {
          mode: "classic",
          updatedAt: 1_787_178_400_000,
          updateId: "mobile-device:chat-visuals-classic",
        },
      }),
    ).toEqual({
      chatVisualModeSyncRecord: {
        mode: "classic",
        updatedAt: 1_787_178_400_000,
        updateId: "mobile-device:chat-visuals-classic",
      },
    });
  });

  it.each([
    { mode: "legacy", updatedAt: 1_787_178_400_000, updateId: "invalid-mode" },
    { mode: "current", updatedAt: -1, updateId: "negative-time" },
    { mode: "classic", updatedAt: 1.5, updateId: "fractional-time" },
    { mode: "current", updatedAt: 1_787_178_400_000, updateId: "   " },
  ])("drops an invalid cached chat visual mode record: %o", (record) => {
    expect(
      sanitizeMobilePreferences({
        chatVisualModeSyncRecord: record,
      } as never),
    ).toEqual({});
  });

  it("keeps a valid interface language sync record", () => {
    expect(
      sanitizeMobilePreferences({
        interfaceLanguageSyncRecord: {
          preference: "de",
          updatedAt: 1_787_178_400_000,
          updateId: "mobile-device:language-de",
        },
      }),
    ).toEqual({
      interfaceLanguageSyncRecord: {
        preference: "de",
        updatedAt: 1_787_178_400_000,
        updateId: "mobile-device:language-de",
      },
    });
  });

  it.each([
    { preference: "fr", updatedAt: 1_787_178_400_000, updateId: "invalid-language" },
    { preference: "system", updatedAt: -1, updateId: "negative-time" },
    { preference: "de", updatedAt: 1.5, updateId: "fractional-time" },
    { preference: "en", updatedAt: 1_787_178_400_000, updateId: "   " },
  ])("drops an invalid cached interface language record: %o", (record) => {
    expect(
      sanitizeMobilePreferences({
        interfaceLanguageSyncRecord: record,
      } as never),
    ).toEqual({});
  });
});

it.effect(
  "retains Better T3, its legacy mirror, and unrelated preferences after storage reload",
  () => {
    const dependencies = makeMemoryPreferenceDependencies();
    const better = { mode: "better-t3", updatedAt: 500, updateId: "mobile:better" } as const;
    const mirror = { ...better, mode: "current" } as const;
    return Effect.gen(function* () {
      const store = yield* make();
      yield* store.savePatch({
        chatVisualModeSyncRecordV2: better,
        chatVisualModeSyncRecord: mirror,
        markdownFontSize: 18,
        deepPlanChecklistExpandedByThread: { "local\u0000thread": true },
      });
      yield* store.savePatch({ codeWordBreak: true });
      const reloaded = yield* store.load;
      expect(reloaded).toMatchObject({
        chatVisualModeSyncRecordV2: better,
        chatVisualModeSyncRecord: mirror,
        markdownFontSize: 18,
        codeWordBreak: true,
        deepPlanChecklistExpandedByThread: { "local\u0000thread": true },
      });
    }).pipe(
      Effect.provideService(MobileDatabase, dependencies.database),
      Effect.provideService(MobileSecureStorage, dependencies.secureStorage),
    );
  },
);

it("drops an invalid V2 chat mode without dropping a valid legacy selection", () => {
  const classic = { mode: "classic", updatedAt: 500, updateId: "legacy:classic" } as const;
  expect(
    sanitizeMobilePreferences({
      chatVisualModeSyncRecord: classic,
      chatVisualModeSyncRecordV2: { ...classic, mode: "unsupported" },
    } as never),
  ).toEqual({ chatVisualModeSyncRecord: classic });
});

it.effect(
  "loads the flat value an installed app stored, with every fork key beside upstream's",
  () => {
    const dependencies = makeMemoryPreferenceDependencies();
    // Written by an installed build: fork and upstream keys share one JSON object.
    const stored = {
      liveActivitiesEnabled: false,
      markdownFontSize: 18,
      codeWordBreak: true,
      language: "de",
      themeMode: "dark",
      toolCallVisibility: "hideSuccessful",
      threadListFilters: { environmentId: null, projectKey: null, projectKeys: ["env:a", "env:b"] },
      threadListSettledShelfExpanded: false,
      modelFavorites: [{ provider: "codex", model: "gpt-5" }],
      composerUsageLimitsVisible: false,
      branchPicksOnlyThisChat: true,
      contextWindowMeterEnabled: true,
      responseMetricsEnabled: false,
      usagePacingEnabled: true,
      usagePacingWorkdayHours: 8,
      presentationAnimationSpeed: 1,
      openSettledProjectGroups: ["env:a"],
      boringThreadListEnabled: true,
      olderProjectsExpanded: true,
      deepPlanChecklistExpandedByThread: { "env\u0000thread": false },
      projectThreadPreviewMigrationVersion: 1,
      sidebarProjectGroupingOverrides: { "env:a": "separate" },
      sidebarHiddenProjects: ["env:b"],
      sidebarProjectOrder: ["env:b", "env:a"],
      sidebarProjectSortOrder: "manual",
      sidebarThreadSortOrder: "created_at",
      sidebarAutoSettleAfterDays: null,
      sidebarAutoSettleOnMerge: false,
      autoSettleOnMerge: false,
      legacyThreadListEnabled: true,
      replyPresentation: "side-chat",
      planModeEnabled: true,
      confirmThreadUnpin: true,
      confirmThreadArchive: true,
      confirmThreadDelete: false,
      timestampFormat: "24-hour",
      appearanceContrast: 120,
      fontFamilySans: "Inter",
      effortDisplay: "label",
      composerRichTextEnabled: false,
      showSkillsInSlashMenu: false,
      pullRequestLinksOpenInApp: false,
      diffIgnoreWhitespace: false,
      diffFilesCollapsed: false,
      diffColorScheme: "red-green",
      browserSearchEngine: "duckduckgo",
      browserCustomSearchUrl: "",
      inAppNotificationsEnabled: true,
      androidBackgroundConnectionEnabled: true,
      boringThreadListMultilineRows: true,
      loadBalancingEnabled: true,
      loadBalancingWeights: { codex: 40 },
      workspaceSidebarWidth: 320,
      workspaceInspectorWidth: null,
      experimentalFetch: true,
      experimentalParallelPlanImplementation: true,
      improvePromptBeforeSend: true,
      voiceInputOutputLanguage: "english",
      threadListV2SettledShelfExpanded: false,
      threadListV2SnoozedShelfExpanded: true,
    };
    return Effect.gen(function* () {
      yield* dependencies.database.savePreferencesJson(JSON.stringify(stored), 1);
      const store = yield* make();
      const loaded = yield* store.load;
      const { betterT3Device, ...rest } = loaded;
      expect(rest).toEqual(stored);
      expect(betterT3Device?.initialization).toBe("existing-install-migration");
      expect(betterT3Device?.flags).toMatchObject({
        "agent.fetch": true,
        "agent.parallelPlanImplementation": true,
        "agent.promptImprovement": true,
        "agent.planMode": true,
        "chat.classicSidebar": true,
      });
    }).pipe(
      Effect.provideService(MobileDatabase, dependencies.database),
      Effect.provideService(MobileSecureStorage, dependencies.secureStorage),
    );
  },
);
