import { BETTER_T3_SETTINGS_CATEGORY_IDS } from "@t3tools/client-runtime/better-t3-settings-layout";
import { EnvironmentId } from "@t3tools/contracts";
import { createInterfaceTranslator } from "@t3tools/shared/interfaceLanguage";
import { describe, expect, it } from "vite-plus/test";

import { buildBetterT3SettingsRows } from "./SettingsRouteScreen.logic";
import { settingsIndexRowId } from "./components/settings-page-targets";
import { filterSettingsSections } from "./settings-search";

const translator = createInterfaceTranslator({ language: "en", locale: "en-US" });

describe("Better T3 mobile settings index", () => {
  it("opens each category directly in the selected environment and identifies its active row", () => {
    const environmentId = EnvironmentId.make("selected-server");
    const rows = buildBetterT3SettingsRows({ translate: translator.message, environmentId });
    for (const category of BETTER_T3_SETTINGS_CATEGORY_IDS) {
      const route = { name: "SettingsBetterT3Category", params: { category, environmentId } };
      expect(rows.filter((row) => row.id === settingsIndexRowId(route))).toEqual([
        expect.objectContaining({ target: route.name, params: route.params }),
      ]);
    }
  });

  it("finds the Better T3 Vault category without hiding the independent Secrets page", () => {
    const rows = buildBetterT3SettingsRows({ translate: translator.message });
    const sections = [
      { title: "Agents", rows: [{ id: "SettingsSecrets", label: "Secrets" }] },
      { title: "Better T3", rows },
    ];
    const ids = (query: string) =>
      filterSettingsSections(sections, query).flatMap((section) =>
        section.rows.map((row) => row.id),
      );
    expect(ids("1password")).toContain("SettingsBetterT3Category:integrations");
    expect(ids("secrets")).toContain("SettingsSecrets");
  });
});
