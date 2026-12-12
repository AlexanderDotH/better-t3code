import { describe, expect, it } from "vite-plus/test";
import * as Schema from "effect/Schema";

import {
  BETTER_T3_FEATURE_REGISTRY,
  BetterT3SettingsBootstrapInputV1,
  BetterT3SettingsV1,
  type BetterT3SwitchFeatureId,
  bootstrapBetterT3SettingsV1,
  makeBetterT3SettingsV1,
  resolveBetterT3FeatureFlag,
} from "./betterT3.ts";

const decodeSettings = Schema.decodeUnknownSync(BetterT3SettingsV1);
const decodeBootstrapInput = Schema.decodeUnknownSync(BetterT3SettingsBootstrapInputV1);
const encodeSettings = Schema.encodeSync(BetterT3SettingsV1);

describe("Better T3 feature registry", () => {
  it("persists message reasoning without enabling it for existing preferences", () => {
    const settings = decodeSettings({
      ...makeBetterT3SettingsV1("existing-install-migration"),
      flags: {
        "agent.reasoningVisibility": true,
        "agent.reasoningWorkingOverlay": false,
        "agent.reasoningInMessage": true,
      },
    });
    expect(decodeSettings(encodeSettings(settings)).flags).toEqual(settings.flags);
    expect(resolveBetterT3FeatureFlag(settings, "agent.reasoningInMessage")).toBe(true);
    expect(
      resolveBetterT3FeatureFlag(
        makeBetterT3SettingsV1("existing-install-migration"),
        "agent.reasoningInMessage",
      ),
    ).toBe(false);
    for (const id of [
      "agent.reasoningVisibility",
      "agent.reasoningWorkingOverlay",
      "agent.reasoningInMessage",
    ] as const) {
      expect(
        BETTER_T3_FEATURE_REGISTRY.find((feature) => feature.id === id)?.availability.surfaces,
      ).toEqual(["web", "desktop", "phone", "tablet"]);
    }
  });

  it("gives every feature one localized descriptor and valid dependencies", () => {
    const ids = BETTER_T3_FEATURE_REGISTRY.map(({ id }) => id);
    const knownIds = new Set(ids);

    expect(new Set(ids).size).toBe(ids.length);
    for (const descriptor of BETTER_T3_FEATURE_REGISTRY) {
      expect(descriptor.labelMessageId).toMatch(/^betterT3\./);
      expect(descriptor.descriptionMessageId).toMatch(/^betterT3\./);
      for (const dependency of descriptor.dependencies) {
        expect(knownIds.has(dependency.featureId)).toBe(true);
        expect(dependency.featureId).not.toBe(descriptor.id);
      }
    }
  });

  it("places composer controls together and omits duplicate Knowledge Graph actions", () => {
    for (const id of [
      "agent.promptImprovement",
      "agent.expandedComposerControls",
      "chat.workspaceCardDeck",
      "chat.cardMorphing",
      "chat.hideComposerDivider",
      "chat.contextWindowSelector",
      "chat.classicBubbleOnly",
    ] as const) {
      expect(BETTER_T3_FEATURE_REGISTRY.find((feature) => feature.id === id)?.section).toBe(
        "composer",
      );
    }
    for (const id of [
      "knowledge.progress",
      "knowledge.rebuild",
      "knowledge.pause",
      "knowledge.clear",
    ])
      expect(BETTER_T3_FEATURE_REGISTRY.some((feature) => feature.id === id)).toBe(false);
    expect(
      BETTER_T3_FEATURE_REGISTRY.find((feature) => feature.id === "agent.expandedComposerControls")
        ?.defaults,
    ).toEqual({ clean: true, existing: true });
  });

  it("keeps the two resource policies independent", () => {
    const admission = BETTER_T3_FEATURE_REGISTRY.find(
      ({ id }) => id === "resource.adaptiveAdmission",
    );
    const suspension = BETTER_T3_FEATURE_REGISTRY.find(
      ({ id }) => id === "resource.processSuspension",
    );

    expect(admission?.dependencies).toEqual([]);
    expect(suspension?.dependencies).toEqual([]);
  });

  it("owns project indexing defaults in the environment while keeping project controls separate", () => {
    for (const [id, controlKind, path] of [
      ["knowledge.projectIndexingMaster", "switch", "projectIndexingEnabled"],
      ["knowledge.projectIndexingDefaultModel", "selector", "projectIndexingDefaultModelSelection"],
    ] as const) {
      expect(BETTER_T3_FEATURE_REGISTRY.find((feature) => feature.id === id)).toMatchObject({
        scope: "environment",
        controlKind,
        defaults: { clean: false, existing: false },
        compatibilityMirrors: [{ store: "server-settings", path, access: "read-write" }],
        availability: {
          capabilities: [
            { name: "projectIndexingVersion", minimumVersion: 3 },
            { name: "projectIndexingDefaultsVersion", minimumVersion: 1 },
          ],
        },
      });
    }
    for (const id of ["knowledge.projectIndexing", "knowledge.projectIndexingReview"] as const) {
      expect(BETTER_T3_FEATURE_REGISTRY.find((feature) => feature.id === id)).toMatchObject({
        scope: "project",
        compatibilityMirrors: [
          { store: "project-settings", path: "projectIndexing", access: "deep-link" },
        ],
      });
    }
  });

  it("keeps the project-index decision model opt-in and version-gated", () => {
    expect(
      BETTER_T3_FEATURE_REGISTRY.find(({ id }) => id === "knowledge.projectIndexingDecisionModel"),
    ).toMatchObject({
      section: "knowledge-automation",
      scope: "environment",
      controlKind: "selector",
      defaults: { clean: false, existing: false },
      compatibilityMirrors: [
        {
          store: "server-settings",
          path: "projectIndexingDecisionModelSelection",
          access: "read-write",
        },
      ],
      availability: {
        capabilities: [
          { name: "projectIndexingVersion", minimumVersion: 3 },
          { name: "decisionModelsVersion", minimumVersion: 1 },
        ],
      },
    });
  });

  it("does not advertise web-only controls on mobile while keeping real server mirrors", () => {
    for (const featureId of [
      "agent.expandedComposerControls",
      "agent.nativeSubagentDisplay",
      "chat.workspaceCardDeck",
      "chat.cardMorphing",
      "chat.hideComposerDivider",
      "chat.characterStreamingMotion",
      "chat.microAnimations",
      "chat.largeTransitions",
      "chat.smoothScrollbar",
      "chat.threadSearchKey",
      "chat.classicBubbleOnly",
      "chat.shiftClickShowLess",
    ] as const) {
      expect(
        BETTER_T3_FEATURE_REGISTRY.find(({ id }) => id === featureId)?.availability.surfaces,
      ).toEqual(["web", "desktop"]);
    }
    for (const id of [
      "chat.agentUi",
      "chat.messageEditing",
      "chat.draftIndicators",
      "integration.suppressErrorsAndWarnings",
      "chat.contextWindowSelector",
    ] as const) {
      expect(
        BETTER_T3_FEATURE_REGISTRY.find((feature) => feature.id === id)?.availability.surfaces,
      ).toEqual(["web", "desktop", "phone", "tablet"]);
    }
  });

  it("advertises the real Git workbench on every client surface", () => {
    const workbench = BETTER_T3_FEATURE_REGISTRY.find(({ id }) => id === "workspace.gitWorkbench");

    expect(workbench?.availability).toEqual({
      surfaces: ["web", "desktop", "phone", "tablet"],
      capabilities: [{ name: "gitWorkbenchVersion", minimumVersion: 1 }],
    });
    expect(workbench?.defaults).toEqual({ clean: true, existing: true });
  });

  it("gates resource diagnostics on every surface through its versioned capability", () => {
    const diagnostics = BETTER_T3_FEATURE_REGISTRY.find(({ id }) => id === "resource.diagnostics");

    expect(diagnostics?.availability).toEqual({
      surfaces: ["web", "desktop", "phone", "tablet"],
      capabilities: [{ name: "resourceDiagnosticsVersion", minimumVersion: 1 }],
    });
  });

  it("gates transcript portability on the agent workflow capability", () => {
    expect(
      BETTER_T3_FEATURE_REGISTRY.find(({ id }) => id === "voice.transcriptPortability")
        ?.availability.capabilities,
    ).toEqual([{ name: "agentWorkflowVersion", minimumVersion: 1 }]);
  });

  it("declares the Mobile Classic preference as a read-write compatibility alias", () => {
    expect(
      BETTER_T3_FEATURE_REGISTRY.find(({ id }) => id === "chat.classicSidebar")
        ?.compatibilityMirrors,
    ).toEqual([
      { store: "client-settings", path: "legacySidebarEnabled", access: "read-write" },
      {
        store: "mobile-preferences",
        path: "legacyThreadListEnabled",
        access: "read-write",
      },
    ]);
  });

  it("keeps AssemblyAI credential presence migration-only instead of a boolean write mirror", () => {
    expect(
      BETTER_T3_FEATURE_REGISTRY.find(({ id }) => id === "voice.assemblyAi")?.compatibilityMirrors,
    ).toEqual([]);
  });

  it("keeps the parallel reviewer in its environment-owned selector", () => {
    expect(
      BETTER_T3_FEATURE_REGISTRY.find(({ id }) => id === "agent.parallelPlanReviewer")
        ?.compatibilityMirrors,
    ).toEqual([
      {
        store: "server-settings",
        path: "parallelPlanReviewModelSelection",
        access: "read-write",
      },
    ]);
  });

  it("keeps the Auto Reasoning model in its environment-owned selector", () => {
    expect(
      BETTER_T3_FEATURE_REGISTRY.find(({ id }) => id === "agent.autoReasoningModel"),
    ).toMatchObject({
      section: "agent-workflows",
      scope: "environment",
      controlKind: "selector",
      compatibilityMirrors: [
        {
          store: "server-settings",
          path: "autoReasoningModelSelection",
          access: "read-write",
        },
      ],
    });
  });

  it.each([
    ["agent.fetch", "agentWorkflowVersion"],
    ["agent.fetchModel", "agentWorkflowVersion"],
    ["agent.parallelPlanImplementation", "agentWorkflowVersion"],
    ["agent.parallelPlanReviewer", "agentWorkflowVersion"],
    ["agent.autoReasoningModel", "agentWorkflowVersion"],
    ["agent.promptImprovement", "agentWorkflowVersion"],
    ["voice.assemblyAi", "environmentSettingsVersion"],
    ["voice.credentials", "environmentSettingsVersion"],
    ["integration.skills", "environmentSettingsVersion"],
    ["workspace.checkpoints", "projectSettingsVersion"],
    ["resource.adaptiveAdmission", "resourceProtectionVersion"],
    ["resource.processSuspension", "resourceProtectionVersion"],
  ] as const)("gates %s on %s version 1", (featureId, capabilityName) => {
    expect(
      BETTER_T3_FEATURE_REGISTRY.find(({ id }) => id === featureId)?.availability.capabilities,
    ).toEqual([{ name: capabilityName, minimumVersion: 1 }]);
  });
});

describe("BetterT3SettingsV1", () => {
  it("defaults presentation motion on independently and retains either device choice", () => {
    expect(
      BETTER_T3_FEATURE_REGISTRY.find(({ id }) => id === "chat.presentationMotion"),
    ).toMatchObject({
      scope: "device",
      controlKind: "switch",
      dependencies: [],
      compatibilityMirrors: [],
      availability: {
        surfaces: ["web", "desktop", "phone", "tablet"],
        capabilities: [],
      },
    });
    for (const origin of ["clean-install", "existing-install-migration"] as const) {
      expect(
        resolveBetterT3FeatureFlag(makeBetterT3SettingsV1(origin), "chat.presentationMotion"),
      ).toBe(true);
      for (const enabled of [true, false]) {
        const settings = makeBetterT3SettingsV1(origin, {
          "chat.presentationMotion": enabled,
          "chat.cardMorphing": !enabled,
          "chat.characterStreamingMotion": !enabled,
        });
        const saved = decodeSettings(encodeSettings(settings));
        expect(resolveBetterT3FeatureFlag(saved, "chat.presentationMotion")).toBe(enabled);
        expect(resolveBetterT3FeatureFlag(saved, "chat.cardMorphing")).toBe(!enabled);
        expect(resolveBetterT3FeatureFlag(saved, "chat.characterStreamingMotion")).toBe(!enabled);
      }
    }
  });

  it("defaults message replies on for every surface and retains an explicit device opt-out", () => {
    expect(BETTER_T3_FEATURE_REGISTRY.find(({ id }) => id === "chat.messageReplies")).toMatchObject(
      {
        scope: "device",
        availability: {
          surfaces: ["web", "desktop", "phone", "tablet"],
          capabilities: [{ name: "messageReplies" }],
        },
      },
    );
    expect(
      BETTER_T3_FEATURE_REGISTRY.find(({ id }) => id === "chat.replyPresentation"),
    ).toMatchObject({
      scope: "device",
      controlKind: "selector",
      availability: { surfaces: ["web", "desktop", "phone", "tablet"], capabilities: [] },
      dependencies: [],
    });
    for (const origin of ["clean-install", "existing-install-migration"] as const) {
      expect(
        resolveBetterT3FeatureFlag(makeBetterT3SettingsV1(origin), "chat.messageReplies"),
      ).toBe(true);
      const settings = makeBetterT3SettingsV1(origin, { "chat.messageReplies": false });
      expect(
        resolveBetterT3FeatureFlag(decodeSettings(encodeSettings(settings)), "chat.messageReplies"),
      ).toBe(false);
    }
  });

  it("keeps notification suppression opt-in and persists both toggle directions", () => {
    for (const origin of ["clean-install", "existing-install-migration"] as const) {
      expect(
        resolveBetterT3FeatureFlag(
          makeBetterT3SettingsV1(origin),
          "integration.suppressErrorsAndWarnings",
        ),
      ).toBe(false);
      for (const enabled of [true, false]) {
        const settings = makeBetterT3SettingsV1(origin, {
          "integration.suppressErrorsAndWarnings": enabled,
        });
        expect(
          resolveBetterT3FeatureFlag(
            decodeSettings(encodeSettings(settings)),
            "integration.suppressErrorsAndWarnings",
          ),
        ).toBe(enabled);
      }
    }
  });

  it("keeps visualizations opt-in and persists both toggle directions independently", () => {
    for (const origin of ["clean-install", "existing-install-migration"] as const) {
      expect(
        resolveBetterT3FeatureFlag(makeBetterT3SettingsV1(origin), "chat.visualizations"),
      ).toBe(false);
      for (const enabled of [true, false]) {
        const settings = makeBetterT3SettingsV1(origin, { "chat.visualizations": enabled });
        expect(
          resolveBetterT3FeatureFlag(
            decodeSettings(encodeSettings(settings)),
            "chat.visualizations",
          ),
        ).toBe(enabled);
        expect(
          resolveBetterT3FeatureFlag(makeBetterT3SettingsV1(origin), "chat.visualizations"),
        ).toBe(false);
      }
    }
  });
  it("keeps Agent UI on by default and persists turning it off", () => {
    for (const origin of ["clean-install", "existing-install-migration"] as const) {
      expect(resolveBetterT3FeatureFlag(makeBetterT3SettingsV1(origin), "chat.agentUi")).toBe(true);
      const settings = makeBetterT3SettingsV1(origin, { "chat.agentUi": false });
      expect(
        resolveBetterT3FeatureFlag(decodeSettings(encodeSettings(settings)), "chat.agentUi"),
      ).toBe(false);
    }
  });
  it("persists the optional composer divider preference in both directions", () => {
    for (const origin of ["clean-install", "existing-install-migration"] as const) {
      expect(
        resolveBetterT3FeatureFlag(makeBetterT3SettingsV1(origin), "chat.hideComposerDivider"),
      ).toBe(false);
      for (const hidden of [true, false]) {
        const settings = makeBetterT3SettingsV1(origin, { "chat.hideComposerDivider": hidden });
        const restored = decodeSettings(encodeSettings(settings));
        expect(resolveBetterT3FeatureFlag(restored, "chat.hideComposerDivider")).toBe(hidden);
      }
    }
  });

  it("enables message editing on clean installs and preserves formerly implicit switches", () => {
    const switchFeatureIds = BETTER_T3_FEATURE_REGISTRY.filter(
      ({ controlKind }) => controlKind === "switch",
    ).map(({ id }) => id as BetterT3SwitchFeatureId);
    const clean = makeBetterT3SettingsV1("clean-install");
    const existing = makeBetterT3SettingsV1("existing-install-migration");

    expect(
      switchFeatureIds.filter((featureId) => resolveBetterT3FeatureFlag(clean, featureId)),
    ).toEqual([
      "chat.agentUi",
      "agent.contextCompaction",
      "agent.expandedComposerControls",
      "chat.messageEditing",
      "chat.messageReplies",
      "chat.presentationMotion",
      "chat.microAnimations",
      "chat.largeTransitions",
      "chat.smoothScrollbar",
      "chat.threadSearchKey",
      "workspace.gitWorkbench",
      "knowledge.graph",
    ]);
    expect(
      switchFeatureIds.filter((featureId) => resolveBetterT3FeatureFlag(existing, featureId)),
    ).toEqual([
      "chat.agentUi",
      "agent.contextCompaction",
      "agent.expandedComposerControls",
      "agent.generalSubagents",
      "agent.projectCoordination",
      "chat.workspaceCardDeck",
      "chat.cardMorphing",
      "chat.messageEditing",
      "chat.messageReplies",
      "chat.characterStreamingMotion",
      "chat.presentationMotion",
      "chat.microAnimations",
      "chat.largeTransitions",
      "chat.smoothScrollbar",
      "chat.threadSearchKey",
      "chat.workingStatusInHeader",
      "chat.shiftClickShowLess",
      "chat.draftIndicators",
      "workspace.gitWorkbench",
      "voice.assemblyAi",
      "knowledge.graph",
      "resource.adaptiveAdmission",
      "resource.processSuspension",
    ]);
  });

  it("keeps clean installs simple while preserving implicit features on migrated installs", () => {
    const clean = makeBetterT3SettingsV1("clean-install");
    const existing = makeBetterT3SettingsV1("existing-install-migration");

    expect(resolveBetterT3FeatureFlag(clean, "chat.workspaceCardDeck")).toBe(false);
    expect(resolveBetterT3FeatureFlag(clean, "chat.characterStreamingMotion")).toBe(false);
    expect(resolveBetterT3FeatureFlag(existing, "chat.classicBubbleOnly")).toBe(false);
    expect(resolveBetterT3FeatureFlag(clean, "knowledge.graph")).toBe(true);
    expect(resolveBetterT3FeatureFlag(existing, "chat.workspaceCardDeck")).toBe(true);
    expect(resolveBetterT3FeatureFlag(existing, "agent.generalSubagents")).toBe(true);
    expect(resolveBetterT3FeatureFlag(existing, "voice.assemblyAi")).toBe(true);
    expect(resolveBetterT3FeatureFlag(existing, "knowledge.graph")).toBe(true);
  });

  it("preserves explicit legacy and new choices across decoding", () => {
    const settings = makeBetterT3SettingsV1("existing-install-migration", {
      "chat.workspaceCardDeck": false,
      "resource.processSuspension": false,
    });
    const decoded = decodeSettings(settings);

    expect(resolveBetterT3FeatureFlag(decoded, "chat.workspaceCardDeck")).toBe(false);
    expect(resolveBetterT3FeatureFlag(decoded, "resource.processSuspension")).toBe(false);
  });

  it("keeps Better T3 subagent display by default and round-trips the native display switch", () => {
    const settings = makeBetterT3SettingsV1("existing-install-migration");
    expect(resolveBetterT3FeatureFlag(settings, "agent.nativeSubagentDisplay")).toBe(false);
    for (const enabled of [true, false]) {
      const stored = decodeSettings(
        encodeSettings({
          ...settings,
          flags: { "agent.nativeSubagentDisplay": enabled },
        }),
      );
      expect(resolveBetterT3FeatureFlag(stored, "agent.nativeSubagentDisplay")).toBe(enabled);
      expect(resolveBetterT3FeatureFlag(stored, "agent.generalSubagents")).toBe(true);
    }
  });

  it("round-trips unknown V1 flags so a mixed-version client does not erase them", () => {
    const decoded = decodeSettings({
      version: 1,
      initialization: "clean-install",
      flags: { "future.feature": true },
    });

    expect(encodeSettings(decoded)).toEqual({
      version: 1,
      initialization: "clean-install",
      flags: { "future.feature": true },
    });
  });
});

describe("BetterT3SettingsBootstrapInputV1", () => {
  it.each([true, false])(
    "preserves the Classic Sidebar choice (%s) through migration and reload",
    (enabled) => {
      const migrated = bootstrapBetterT3SettingsV1({
        version: 1,
        initialization: "existing-install-migration",
        persistedSettings: null,
        compatibilityFlags: [{ featureId: "chat.classicSidebar", enabled }],
      });
      const reloaded = decodeSettings(encodeSettings(migrated));
      const upgraded = bootstrapBetterT3SettingsV1({
        version: 1,
        initialization: "existing-install-migration",
        persistedSettings: reloaded,
        compatibilityFlags: [{ featureId: "chat.classicSidebar", enabled: !enabled }],
      });

      expect(resolveBetterT3FeatureFlag(reloaded, "chat.classicSidebar")).toBe(enabled);
      expect(resolveBetterT3FeatureFlag(upgraded, "chat.classicSidebar")).toBe(enabled);
    },
  );

  it("seeds only missing flags from persisted compatibility mirrors", () => {
    const input = decodeBootstrapInput({
      version: 1,
      initialization: "existing-install-migration",
      persistedSettings: {
        version: 1,
        initialization: "existing-install-migration",
        flags: { "chat.classicSidebar": false },
      },
      compatibilityFlags: [
        { featureId: "chat.classicSidebar", enabled: true },
        { featureId: "agent.fetch", enabled: true },
        { featureId: "agent.planMode", enabled: false },
      ],
    });

    expect(bootstrapBetterT3SettingsV1(input)).toEqual({
      version: 1,
      initialization: "existing-install-migration",
      flags: {
        "chat.classicSidebar": false,
        "agent.fetch": true,
        "agent.planMode": false,
      },
    });
  });

  it("distinguishes a clean bootstrap from an existing persisted installation", () => {
    const clean = bootstrapBetterT3SettingsV1({
      version: 1,
      initialization: "clean-install",
      persistedSettings: null,
      compatibilityFlags: [],
    });
    const existing = bootstrapBetterT3SettingsV1({
      version: 1,
      initialization: "existing-install-migration",
      persistedSettings: null,
      compatibilityFlags: [],
    });

    expect(resolveBetterT3FeatureFlag(clean, "voice.assemblyAi")).toBe(false);
    expect(resolveBetterT3FeatureFlag(existing, "voice.assemblyAi")).toBe(true);
    expect(resolveBetterT3FeatureFlag(clean, "chat.workspaceCardDeck")).toBe(false);
    expect(resolveBetterT3FeatureFlag(existing, "chat.workspaceCardDeck")).toBe(true);
  });

  it("rejects unknown compatibility feature ids at the versioned boundary", () => {
    expect(() =>
      decodeBootstrapInput({
        version: 1,
        initialization: "existing-install-migration",
        persistedSettings: null,
        compatibilityFlags: [{ featureId: "future.unknown", enabled: true }],
      }),
    ).toThrow();
  });
});
