import {
  BETTER_T3_FEATURE_REGISTRY,
  DEFAULT_CLEAN_BETTER_T3_SETTINGS_V1,
  DEFAULT_EXISTING_BETTER_T3_SETTINGS_V1,
  ProviderDriverKind,
  type BetterT3SwitchFeatureId,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  ADDITIONAL_BETTER_T3_PROVIDER_DRIVERS,
  buildBetterT3ControlStates,
  buildBetterT3SwitchSettingsPatch,
  buildBetterT3SwitchStates,
  findBetterT3BlockingSwitch,
  partitionBetterT3ProviderRows,
  resolveSelectedBetterT3EnvironmentId,
  updateBetterT3FeatureFlag,
} from "./BetterT3SettingsPanel.logic";

describe("buildBetterT3SwitchStates", () => {
  it("keeps registry order while honoring clean and migrated defaults", () => {
    const clean = buildBetterT3SwitchStates({
      registry: BETTER_T3_FEATURE_REGISTRY,
      device: DEFAULT_CLEAN_BETTER_T3_SETTINGS_V1,
      environment: DEFAULT_CLEAN_BETTER_T3_SETTINGS_V1,
      surface: "web",
      capabilities: {},
    });
    const migrated = buildBetterT3SwitchStates({
      registry: BETTER_T3_FEATURE_REGISTRY,
      device: DEFAULT_EXISTING_BETTER_T3_SETTINGS_V1,
      environment: DEFAULT_EXISTING_BETTER_T3_SETTINGS_V1,
      surface: "web",
      capabilities: {},
    });

    expect(clean.map((entry) => entry.descriptor.id)).toEqual(
      BETTER_T3_FEATURE_REGISTRY.filter((entry) => entry.controlKind === "switch").map(
        (entry) => entry.id,
      ),
    );
    expect(clean.find((entry) => entry.descriptor.id === "chat.workspaceCardDeck")?.enabled).toBe(
      false,
    );
    expect(
      migrated.find((entry) => entry.descriptor.id === "chat.workspaceCardDeck")?.enabled,
    ).toBe(true);
  });

  it("blocks dependent switches without mutating their stored preference", () => {
    const states = buildBetterT3SwitchStates({
      registry: BETTER_T3_FEATURE_REGISTRY,
      device: {
        version: 1,
        initialization: "clean-install",
        flags: { "chat.cardMorphing": true, "chat.workspaceCardDeck": false },
      },
      environment: DEFAULT_CLEAN_BETTER_T3_SETTINGS_V1,
      surface: "web",
      capabilities: {},
    });

    expect(states.find((entry) => entry.descriptor.id === "chat.cardMorphing")).toMatchObject({
      enabled: true,
      availability: "blocked",
    });
  });
});

describe("findBetterT3BlockingSwitch", () => {
  it("names the switch that unblocks a control, following a blocked parent to its cause", () => {
    const blockingSwitch = (flags: Partial<Record<BetterT3SwitchFeatureId, boolean>>) => {
      const features = buildBetterT3ControlStates({
        registry: BETTER_T3_FEATURE_REGISTRY,
        device: { version: 1, initialization: "clean-install", flags },
        environment: DEFAULT_CLEAN_BETTER_T3_SETTINGS_V1,
        surface: "web",
        capabilities: {},
      });
      const style = features.find((entry) => entry.descriptor.id === "chat.cardSwitchStyle")!;
      return findBetterT3BlockingSwitch(style, features)?.descriptor.id ?? null;
    };

    expect(blockingSwitch({ "chat.workspaceCardDeck": false, "chat.cardMorphing": true })).toBe(
      "chat.workspaceCardDeck",
    );
    expect(blockingSwitch({ "chat.workspaceCardDeck": true, "chat.cardMorphing": false })).toBe(
      "chat.cardMorphing",
    );
    expect(
      blockingSwitch({ "chat.workspaceCardDeck": true, "chat.cardMorphing": true }),
    ).toBeNull();
  });
});

describe("buildBetterT3ControlStates", () => {
  it("allows notification suppression on the device while disconnected", () => {
    const controls = buildBetterT3ControlStates({
      registry: BETTER_T3_FEATURE_REGISTRY,
      device: DEFAULT_CLEAN_BETTER_T3_SETTINGS_V1,
      environment: DEFAULT_CLEAN_BETTER_T3_SETTINGS_V1,
      surface: "desktop",
      capabilities: {},
      environmentAvailable: false,
    });

    expect(
      controls.find((entry) => entry.descriptor.id === "integration.suppressErrorsAndWarnings"),
    ).toMatchObject({ value: false, availability: { state: "available" } });
    expect(
      buildBetterT3SwitchSettingsPatch("integration.suppressErrorsAndWarnings", true, "device"),
    ).toEqual({
      betterT3Device: { version: 1, flags: { "integration.suppressErrorsAndWarnings": true } },
    });
  });

  it("uses the selected environment's visualization flag and requires renderer capability", () => {
    for (const supported of [true, false]) {
      for (const enabled of [true, false]) {
        const states = buildBetterT3ControlStates({
          registry: BETTER_T3_FEATURE_REGISTRY,
          device: {
            ...DEFAULT_CLEAN_BETTER_T3_SETTINGS_V1,
            flags: { "chat.visualizations": !enabled },
          },
          environment: {
            ...DEFAULT_CLEAN_BETTER_T3_SETTINGS_V1,
            flags: { "chat.visualizations": enabled },
          },
          surface: "web",
          capabilities: supported ? { visualizationsVersion: 1 } : {},
        });
        expect(states.find((entry) => entry.descriptor.id === "chat.visualizations")).toMatchObject(
          {
            value: enabled,
            availability: { state: supported ? "available" : "unsupported" },
          },
        );
      }
    }
    expect(buildBetterT3SwitchSettingsPatch("chat.visualizations", true, "environment")).toEqual({
      betterT3Environment: { version: 1, flags: { "chat.visualizations": true } },
    });
  });
  it("offers Project knowledge as one switch without the removed index actions", () => {
    const legacy = buildBetterT3ControlStates({
      registry: BETTER_T3_FEATURE_REGISTRY,
      device: DEFAULT_CLEAN_BETTER_T3_SETTINGS_V1,
      environment: DEFAULT_CLEAN_BETTER_T3_SETTINGS_V1,
      surface: "web",
      capabilities: {},
    });
    const current = buildBetterT3ControlStates({
      registry: BETTER_T3_FEATURE_REGISTRY,
      device: DEFAULT_CLEAN_BETTER_T3_SETTINGS_V1,
      environment: DEFAULT_CLEAN_BETTER_T3_SETTINGS_V1,
      surface: "web",
      capabilities: { projectKnowledgeVersion: 1 },
    });

    expect(legacy).toHaveLength(BETTER_T3_FEATURE_REGISTRY.length);
    for (const id of [
      "knowledge.progress",
      "knowledge.rebuild",
      "knowledge.pause",
      "knowledge.clear",
    ])
      expect(current.some((entry) => entry.descriptor.id === id)).toBe(false);
    expect(current.find((entry) => entry.descriptor.id === "knowledge.graph")).toBeDefined();
  });

  it("marks desktop-only controls unsupported on phone without hiding them", () => {
    const controls = buildBetterT3ControlStates({
      registry: BETTER_T3_FEATURE_REGISTRY,
      device: DEFAULT_CLEAN_BETTER_T3_SETTINGS_V1,
      environment: DEFAULT_CLEAN_BETTER_T3_SETTINGS_V1,
      surface: "phone",
      capabilities: {},
    });

    expect(controls.find((entry) => entry.descriptor.id === "chat.sidebarPosition")).toMatchObject({
      availability: { state: "unsupported" },
    });
  });

  it("keeps device controls usable while an environment-scoped control is unavailable offline", () => {
    const controls = buildBetterT3ControlStates({
      registry: BETTER_T3_FEATURE_REGISTRY,
      device: DEFAULT_CLEAN_BETTER_T3_SETTINGS_V1,
      environment: DEFAULT_EXISTING_BETTER_T3_SETTINGS_V1,
      surface: "web",
      capabilities: {},
      environmentAvailable: false,
    });

    expect(controls.find((entry) => entry.descriptor.id === "agent.planMode")).toMatchObject({
      availability: { state: "available" },
    });
    expect(controls.find((entry) => entry.descriptor.id === "voice.assemblyAi")).toMatchObject({
      availability: { state: "unavailable" },
    });
  });

  it("blocks an enabled dependency when its parent is unavailable on the current surface", () => {
    const classicSidebar = BETTER_T3_FEATURE_REGISTRY.find(
      ({ id }) => id === "chat.classicSidebar",
    )!;
    const shiftClickShowLess = BETTER_T3_FEATURE_REGISTRY.find(
      ({ id }) => id === "chat.shiftClickShowLess",
    )!;
    const controls = buildBetterT3ControlStates({
      registry: [
        {
          ...classicSidebar,
          availability: { ...classicSidebar.availability, surfaces: ["desktop"] },
        },
        {
          ...shiftClickShowLess,
          availability: { ...shiftClickShowLess.availability, surfaces: ["web"] },
          dependencies: [{ featureId: "chat.classicSidebar", condition: "enabled" }],
        },
      ],
      device: {
        ...DEFAULT_CLEAN_BETTER_T3_SETTINGS_V1,
        flags: {
          "chat.classicSidebar": true,
          "chat.shiftClickShowLess": true,
        },
      },
      environment: DEFAULT_CLEAN_BETTER_T3_SETTINGS_V1,
      surface: "web",
      capabilities: {},
    });

    expect(controls.find((entry) => entry.descriptor.id === "chat.classicSidebar")).toMatchObject({
      availability: { state: "unsupported" },
    });
    expect(
      controls.find((entry) => entry.descriptor.id === "chat.shiftClickShowLess"),
    ).toMatchObject({ availability: { state: "blocked" }, value: true });
  });

  it("blocks the plan bubble while the Card Deck composer is disabled", () => {
    const controls = buildBetterT3ControlStates({
      registry: BETTER_T3_FEATURE_REGISTRY,
      device: {
        ...DEFAULT_CLEAN_BETTER_T3_SETTINGS_V1,
        flags: {
          "chat.classicBubbleOnly": true,
          "chat.workspaceCardDeck": false,
        },
      },
      environment: DEFAULT_CLEAN_BETTER_T3_SETTINGS_V1,
      surface: "web",
      capabilities: {},
    });

    expect(
      controls.find((entry) => entry.descriptor.id === "chat.classicBubbleOnly"),
    ).toMatchObject({ availability: { state: "blocked" }, value: true });
  });
});

describe("resolveSelectedBetterT3EnvironmentId", () => {
  it("uses the requested connected environment and falls back to the primary environment", () => {
    const options = [{ environmentId: "primary" }, { environmentId: "remote" }];

    expect(resolveSelectedBetterT3EnvironmentId(options, "remote", "primary")).toBe("remote");
    expect(resolveSelectedBetterT3EnvironmentId(options, "missing", "primary")).toBe("primary");
  });

  it("falls back to the first environment and returns null when none exist", () => {
    expect(resolveSelectedBetterT3EnvironmentId([{ environmentId: "remote" }], null, null)).toBe(
      "remote",
    );
    expect(resolveSelectedBetterT3EnvironmentId([], "missing", "primary")).toBeNull();
  });
});

describe("updateBetterT3FeatureFlag", () => {
  it("preserves initialization and unrelated preferences while changing one feature", () => {
    const original = {
      version: 1 as const,
      initialization: "existing-install-migration" as const,
      flags: {
        "chat.workspaceCardDeck": true,
        "chat.cardMorphing": true,
      },
    };

    expect(updateBetterT3FeatureFlag(original, "chat.workspaceCardDeck", false)).toEqual({
      ...original,
      flags: {
        "chat.workspaceCardDeck": false,
        "chat.cardMorphing": true,
      },
    });
  });
});

describe("buildBetterT3SwitchSettingsPatch", () => {
  it("changes the subagent display on this device without changing delegation settings", () => {
    for (const enabled of [true, false]) {
      expect(
        buildBetterT3SwitchSettingsPatch("agent.nativeSubagentDisplay", enabled, "device"),
      ).toEqual({
        betterT3Device: { version: 1, flags: { "agent.nativeSubagentDisplay": enabled } },
      });
    }
  });
  it("writes device registry flags and the existing Plan mode compatibility mirror together", () => {
    expect(buildBetterT3SwitchSettingsPatch("agent.planMode", true, "device")).toEqual({
      betterT3Device: { version: 1, flags: { "agent.planMode": true } },
      planModeEnabled: true,
    });
  });

  it("keeps environment-only invariants out of client settings", () => {
    expect(
      buildBetterT3SwitchSettingsPatch("resource.processSuspension", false, "environment"),
    ).toEqual({
      betterT3Environment: {
        version: 1,
        flags: { "resource.processSuspension": false },
      },
    });
  });

  it("persists both reverse states for every registered switch", () => {
    for (const descriptor of BETTER_T3_FEATURE_REGISTRY) {
      if (descriptor.controlKind !== "switch") continue;
      const featureId = descriptor.id as BetterT3SwitchFeatureId;
      for (const enabled of [true, false]) {
        const patch = buildBetterT3SwitchSettingsPatch(featureId, enabled, descriptor.scope);
        const registrySettings =
          descriptor.scope === "device" ? patch.betterT3Device : patch.betterT3Environment;
        expect(registrySettings?.flags?.[featureId], featureId).toBe(enabled);
      }
    }
  });
});

describe("partitionBetterT3ProviderRows", () => {
  it("preserves order and groups additional Better T3 drivers", () => {
    const rows = [
      "codex",
      "chatgpt",
      "gemini",
      "claudeAgent",
      "openrouter",
      "openai",
      "openaiCompatible",
      "lmstudio",
      "fireworks",
    ].map((driver, index) => ({ id: index, driver: ProviderDriverKind.make(driver) }));

    expect(ADDITIONAL_BETTER_T3_PROVIDER_DRIVERS).toEqual([
      ProviderDriverKind.make("chatgpt"),
      ProviderDriverKind.make("gemini"),
      ProviderDriverKind.make("openrouter"),
      ProviderDriverKind.make("openai"),
      ProviderDriverKind.make("openaiCompatible"),
      ProviderDriverKind.make("lmstudio"),
      ProviderDriverKind.make("fireworks"),
    ]);
    expect(partitionBetterT3ProviderRows(rows)).toEqual({
      core: [rows[0], rows[3]],
      additional: [rows[1], rows[2], rows[4], rows[5], rows[6], rows[7], rows[8]],
    });
  });
});
