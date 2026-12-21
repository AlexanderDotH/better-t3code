import { planMobileSettingReset } from "@t3tools/client-runtime/mobile-setting-reset";
import {
  DEFAULT_SERVER_SETTINGS,
  type EnvironmentId,
  type ProjectId,
  type ServerSettings,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import type { SettingsTarget } from "./settings-environment-filter";
import {
  managedSettingReason,
  planMobileScopedSettingsClear,
  planMobileScopedSettingsPatch,
  resolveMobileSettingsTargets,
  uniformMobileSetting,
} from "./settings-scoped-server";

const firstId = "first" as EnvironmentId;
const secondId = "second" as EnvironmentId;
const firstProject = "first-project" as ProjectId;
const secondProject = "second-project" as ProjectId;

describe("mobile usage-limit settings across environments", () => {
  it.each(["autoResumeLimitedThreads"] as const)(
    "shows %s as mixed and can enable it everywhere without changing other settings",
    (key) => {
      const targets = resolveMobileSettingsTargets(
        [
          environment(firstId, { ...DEFAULT_SERVER_SETTINGS, [key]: true }),
          environment(secondId, { ...DEFAULT_SERVER_SETTINGS, [key]: false }),
        ],
        null,
      );

      expect(uniformMobileSetting(targets, key)).toBeNull();
      const writes = planMobileScopedSettingsPatch(targets, false, { [key]: true });
      expect(writes).toEqual([
        { environmentId: firstId, patch: { [key]: true } },
        { environmentId: secondId, patch: { [key]: true } },
      ]);
      const updatedTargets = targets.map((target) => ({
        ...target,
        settings: {
          ...target.settings,
          [key]:
            writes.find((write) => write.environmentId === target.environment.environmentId)?.patch[
              key
            ] ?? target.settings[key],
        },
      }));
      expect(uniformMobileSetting(updatedTargets, key)).toBe(true);
      expect(uniformMobileSetting(targets.slice(0, 1), key)).toBe(true);
      expect(uniformMobileSetting(targets.slice(1), key)).toBe(false);
      expect(uniformMobileSetting([], key)).toBeNull();
    },
  );
});

function environment(environmentId: EnvironmentId, settings: ServerSettings): SettingsTarget {
  return {
    environmentId,
    label: String(environmentId),
    connection: { phase: "connected" },
    serverConfig: {
      settings,
      environment: { capabilities: { projectSettingsOverrides: true } },
    },
  } as SettingsTarget;
}

describe("mobile project settings scope", () => {
  it("edits each checkout's own override without changing either environment default", () => {
    const firstSettings: ServerSettings = {
      ...DEFAULT_SERVER_SETTINGS,
      responseStreamingMode: "paragraph",
      projectSettingsOverrides: { [firstProject]: { defaultAutoPull: true } },
    };
    const secondSettings: ServerSettings = {
      ...DEFAULT_SERVER_SETTINGS,
      responseStreamingMode: "turn",
      projectSettingsOverrides: {},
    };
    const targets = resolveMobileSettingsTargets(
      [environment(firstId, firstSettings), environment(secondId, secondSettings)],
      [
        { environmentId: firstId, id: firstProject },
        { environmentId: secondId, id: secondProject },
      ],
    );

    const writes = planMobileScopedSettingsPatch(targets, true, {
      responseStreamingMode: "turn",
    });
    expect(writes).toEqual([
      {
        environmentId: firstId,
        patch: {
          projectSettingsOverrides: {
            [firstProject]: { defaultAutoPull: true, responseStreamingMode: "turn" },
          },
        },
      },
      {
        environmentId: secondId,
        patch: { projectSettingsOverrides: { [secondProject]: { responseStreamingMode: "turn" } } },
      },
    ]);
    expect(firstSettings.responseStreamingMode).toBe("paragraph");
    expect(secondSettings.responseStreamingMode).toBe("turn");
  });

  it("resets only the selected page's override and rejects environment-wide writes", () => {
    const settings: ServerSettings = {
      ...DEFAULT_SERVER_SETTINGS,
      projectSettingsOverrides: {
        [firstProject]: { defaultAutoPull: true, responseStreamingMode: "turn" },
      },
    };
    const targets = resolveMobileSettingsTargets(
      [environment(firstId, settings)],
      [{ environmentId: firstId, id: firstProject }],
    );

    expect(planMobileScopedSettingsClear(targets, ["responseStreamingMode"])).toEqual([
      {
        environmentId: firstId,
        patch: { projectSettingsOverrides: { [firstProject]: { defaultAutoPull: true } } },
      },
    ]);
    expect(
      planMobileScopedSettingsPatch(targets, true, { enableProviderUpdateChecks: false }),
    ).toEqual([]);
  });
});

describe("managed settings across environments", () => {
  it("names the manager when any selected environment locks the setting", () => {
    const managed = {
      ...environment(secondId, DEFAULT_SERVER_SETTINGS),
      serverConfig: {
        ...environment(secondId, DEFAULT_SERVER_SETTINGS).serverConfig,
        managedPolicy: { organization: "Example Corp", lockedSettings: ["storageCleanup"] },
      },
    } as SettingsTarget;
    const targets = resolveMobileSettingsTargets(
      [environment(firstId, DEFAULT_SERVER_SETTINGS), managed],
      null,
    );

    expect(managedSettingReason(targets, ["storageCleanup.logsAfterDays"])).toBe(
      "Managed by Example Corp.",
    );
    expect(managedSettingReason(targets, ["defaultAutoPull", "storageCleanup"])).toBe(
      "Managed by Example Corp.",
    );
    expect(managedSettingReason(targets, ["defaultAutoPull"])).toBeUndefined();
    expect(managedSettingReason(targets.slice(0, 1), ["storageCleanup"])).toBeUndefined();
  });
});

describe("mobile setting resets", () => {
  it("uses a single default and rejects a disconnected, managed or read-only selection", () => {
    const key = "defaultAutoPull";
    const settings = { ...DEFAULT_SERVER_SETTINGS, [key]: !DEFAULT_SERVER_SETTINGS[key] };
    const targets = resolveMobileSettingsTargets(
      [environment(firstId, settings), environment(secondId, DEFAULT_SERVER_SETTINGS)],
      null,
    );
    expect(planMobileSettingReset(targets, key, true)).toMatchObject({
      scope: { environment: "first, second" },
      disabled: false,
      action: { kind: "write", patch: { [key]: DEFAULT_SERVER_SETTINGS[key] } },
    });
    expect(planMobileSettingReset(targets.slice(1), key, true)).toBeNull();
    expect(planMobileSettingReset(targets, key, false)?.disabled).toBe(true);
    const first = targets[0]!;
    expect(
      planMobileSettingReset(
        [{ ...first, environment: { ...first.environment, connection: { phase: "offline" } } }],
        key,
        true,
      )?.disabled,
    ).toBe(true);
    const managed = {
      ...first.environment,
      serverConfig: {
        ...first.environment.serverConfig,
        managedPolicy: { organization: "Example", lockedSettings: [key] },
      },
    } as SettingsTarget;
    expect(
      planMobileSettingReset(resolveMobileSettingsTargets([managed], null), key, true)?.disabled,
    ).toBe(true);
  });

  it("clears one project override instead of pinning the built-in default", () => {
    const settings = {
      ...DEFAULT_SERVER_SETTINGS,
      projectSettingsOverrides: {
        [firstProject]: {
          defaultAutoPull: DEFAULT_SERVER_SETTINGS.defaultAutoPull,
          branchNamePrefix: "feat/",
        },
      },
    };
    const targets = resolveMobileSettingsTargets(
      [environment(firstId, settings)],
      [{ environmentId: firstId, id: firstProject }],
    );
    const reset = planMobileSettingReset(targets, "defaultAutoPull", true);
    if (reset?.action.kind !== "clear") throw new Error("Expected a project reset");
    expect(planMobileScopedSettingsClear(targets, [reset.action.key])).toEqual([
      {
        environmentId: firstId,
        patch: { projectSettingsOverrides: { [firstProject]: { branchNamePrefix: "feat/" } } },
      },
    ]);
    expect(planMobileSettingReset(targets, "enableProviderUpdateChecks", true)).toBeNull();
  });
});
