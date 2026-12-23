import { EnvironmentId } from "@t3tools/contracts";
import { createInterfaceTranslator } from "@t3tools/shared/interfaceLanguage";
import { mFallback } from "gt-react-native";
import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("react-native", () => ({ Platform: { OS: "ios" } }));

import { betterT3SettingsSections, type BetterT3SettingsContext } from "./betterT3SettingsSections";

const translator = createInterfaceTranslator({ language: "en", locale: "en-US" });
const context: BetterT3SettingsContext = {
  labels: {
    connections: "Connections",
    code: "Code",
    notifications: "Notifications",
    projectOverview: "Project overview",
    projectScripts: "Project scripts",
    apps: "Apps",
    manageExtensions: "Manage extensions",
    statistics: "Costs, tokens & limits",
    costs: "Costs",
    tokens: "Tokens",
    limits: "Limits",
    secrets: "Secrets",
    updateEverything: "Update everything",
    serverDiagnostics: "Server diagnostics",
  },
  resolve: mFallback,
  translate: translator.message,
  noServerTargets: false,
  environmentId: EnvironmentId.make("selected-server"),
  secretsEnabled: true,
};

type Row = Parameters<typeof betterT3SettingsSections>[0][number]["rows"][number];
const row = (id: string, label = id) =>
  ({ id, icon: "gearshape", label, target: id }) as unknown as Row;

/** The sections upstream's settings list builds, by row id. */
const upstreamSections = [
  { rows: [row("pullRequests"), row("usage")] },
  {
    title: "Connections",
    rows: [row("account"), row("SettingsEnvironments"), row("SettingsNotifications")],
  },
  {
    rows: [
      row("SettingsOrganization"),
      row("SettingsAppearance"),
      row("SettingsThreadRows"),
      row("SettingsFollowUp"),
      row("SettingsNavigation"),
      row("SettingsKeyboard"),
      row("SettingsVoice"),
    ],
  },
  {
    title: "Agents",
    rows: [row("SettingsProviderAccounts"), row("SettingsThreads"), row("SettingsScheduledTasks")],
  },
  {
    title: "Code",
    rows: [
      row("SettingsProjectOverview", "Projects"),
      row("SettingsEnvironmentSourceControl"),
      row("SettingsWorktrees"),
    ],
  },
  {
    rows: [
      row("SettingsEnvironmentMaintenance"),
      row("SettingsLabs"),
      row("SettingsAbout"),
      row("SettingsArchive"),
    ],
  },
];

const idsBySection = (sections: ReturnType<typeof betterT3SettingsSections>) =>
  sections.map((section) => [section.title, section.rows.map((entry) => entry.id)] as const);

describe("betterT3SettingsSections", () => {
  it("places upstream's pages and the fork's pages in the Better T3 groups", () => {
    expect(idsBySection(betterT3SettingsSections(upstreamSections, context))).toEqual([
      [undefined, ["pullRequests"]],
      ["General", ["SettingsOrganization", "SettingsNotifications"]],
      [
        "Appearance",
        [
          "SettingsAppearance",
          "SettingsThreadRows",
          "SettingsBetterT3Category:sidebar",
          "SettingsNavigation",
        ],
      ],
      [
        "Chat",
        [
          "SettingsFollowUp",
          "SettingsBetterT3Category:composer",
          "SettingsKeyboard",
          "SettingsVoice",
        ],
      ],
      [
        "Agents",
        [
          "SettingsProviderAccounts",
          "SettingsThreads",
          "SettingsAgents",
          "SettingsBetterT3Category:agents",
          "SettingsScheduledTasks",
        ],
      ],
      [
        "Projects",
        [
          "SettingsProjectOverview",
          "SettingsEnvironmentSourceControl",
          "SettingsDiffs",
          "SettingsWorktrees",
          "SettingsProjectScripts",
          "SettingsBetterT3Category:workspace",
          "SettingsBetterT3Category:knowledge",
          "SettingsProjects",
        ],
      ],
      [
        "Extensions",
        ["SettingsApps", "SettingsExtensions", "SettingsBetterT3Category:integrations"],
      ],
      ["Usage", ["SettingsUsage", "SettingsBetterT3Category:usage"]],
      [
        "System",
        [
          "account",
          "SettingsEnvironments",
          "SettingsDevices",
          "SettingsSecrets",
          "SettingsBetterT3Category:system",
          "SettingsEnvironmentMaintenance",
          "SettingsUpdateEverything",
          "SettingsServerDiagnostics",
          "SettingsLabs",
          "SettingsArchive",
          "SettingsAbout",
        ],
      ],
    ]);
  });

  it("keeps upstream's row content and renames only the project page", () => {
    const rows = betterT3SettingsSections(upstreamSections, context).flatMap(
      (section) => section.rows,
    );
    expect(rows.find((entry) => entry.id === "SettingsProjectOverview")).toEqual({
      ...row("SettingsProjectOverview", "Project overview"),
      searchTerms: ["Code"],
    });
    expect(rows.find((entry) => entry.id === "SettingsKeyboard")).toEqual(row("SettingsKeyboard"));
  });

  it("keeps a page it does not know visible in upstream's section", () => {
    const sections = betterT3SettingsSections(
      [...upstreamSections, { title: "New", rows: [row("SettingsFromUpstream")] }],
      context,
    );
    expect(idsBySection(sections).slice(0, 2)).toEqual([
      [undefined, ["pullRequests"]],
      ["New", ["SettingsFromUpstream"]],
    ]);
  });

  it("shows notifications without a signed-in account section", () => {
    const sections = betterT3SettingsSections(
      [{ rows: [] }, { title: "Connections", rows: [row("SettingsEnvironments")] }],
      context,
    );
    expect(idsBySection(sections)[1]).toEqual([
      "General",
      expect.arrayContaining(["SettingsNotifications"]),
    ]);
  });
});
