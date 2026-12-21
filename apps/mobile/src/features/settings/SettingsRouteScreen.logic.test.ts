import {
  BETTER_T3_SETTINGS_CATEGORY_IDS,
  mobileSettingsSections,
} from "@t3tools/client-runtime/better-t3-settings-layout";
import { mFallback } from "gt-react-native";
import { EnvironmentId } from "@t3tools/contracts";
import { createInterfaceTranslator } from "@t3tools/shared/interfaceLanguage";
import { describe, expect, it } from "vite-plus/test";

import { buildBetterT3SettingsRows } from "./SettingsRouteScreen.logic";
import { settingsIndexRowId } from "./components/settings-page-targets";
import { filterSettingsSections } from "./settings-search";

const translator = createInterfaceTranslator({ language: "en", locale: "en-US" });

describe("Better T3 mobile settings index", () => {
  it("routes merged sections to their native pages and preserves environment targets for standalone categories", () => {
    const environmentId = EnvironmentId.make("selected-server");
    const rows = buildBetterT3SettingsRows({ translate: translator.message, environmentId });
    const merged = new Map([
      ["general", "SettingsOrganization"],
      ["appearance", "SettingsAppearance"],
      ["chat", "SettingsFollowUp"],
      ["voice", "SettingsVoice"],
    ]);
    const visible = mobileSettingsSections(rows, mFallback).flatMap((section) => section.rows);
    expect(visible).toHaveLength(BETTER_T3_SETTINGS_CATEGORY_IDS.length);
    for (const category of BETTER_T3_SETTINGS_CATEGORY_IDS) {
      const route = { name: "SettingsBetterT3Category", params: { category, environmentId } };
      expect(visible.filter((row) => row.id === settingsIndexRowId(route))).toEqual([
        expect.objectContaining(
          merged.has(category)
            ? { target: merged.get(category) }
            : { target: route.name, params: route.params },
        ),
      ]);
    }
  });

  it("assigns each available page once and skips unsupported sections", () => {
    const pages = {
      general: 1,
      appearance: 2,
      chat: 3,
      providers: 4,
      projects: 5,
      integrations: 6,
      statistics: 7,
      devices: 8,
    };
    expect(
      mobileSettingsSections(pages, mFallback).map(({ title, rows }) => [title, rows]),
    ).toEqual([
      ["General", [1]],
      ["Appearance", [2]],
      ["Chat", [3]],
      ["Agents", [4]],
      ["Projects", [5]],
      ["Extensions", [6]],
      ["Usage", [7]],
      ["System", [8]],
    ]);
    expect(mobileSettingsSections({ chat: 3, devices: 8 }, mFallback)).toEqual([
      { title: "Chat", rows: [3] },
      { title: "System", rows: [8] },
    ]);
  });

  it("finds the Better T3 Vault category without hiding the independent Secrets page", () => {
    const rows = buildBetterT3SettingsRows({ translate: translator.message });
    const sections = [
      { title: "System", rows: [{ id: "SettingsSecrets", label: "Secrets" }] },
      { title: "Agents", rows: [{ id: "SettingsAgents", label: "Agent settings" }] },
      ...mobileSettingsSections(rows, mFallback),
    ];
    const ids = (query: string) =>
      filterSettingsSections(sections, query).flatMap((section) =>
        section.rows.map((row) => row.id),
      );
    expect(ids("1password")).toContain("SettingsBetterT3Category:integrations");
    expect(ids("import mcp json")).toContain("SettingsBetterT3Category:integrations");
    expect(ids("import mcp json")).not.toContain("SettingsAgents");
    expect(ids("secrets")).toContain("SettingsSecrets");
    expect(ids("Better T3")).toContain("SettingsOrganization");
    expect(ids("reply presentation")).toContain("SettingsFollowUp");
    expect(ids("streaming haptics")).toContain("SettingsFollowUp");
  });
});
