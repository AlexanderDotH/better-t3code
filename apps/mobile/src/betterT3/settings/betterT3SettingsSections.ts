import {
  mobileSettingsSections,
  type MobileSettingsPage,
} from "@t3tools/client-runtime/better-t3-settings-layout";
import type { EnvironmentId } from "@t3tools/contracts";
import type { InterfaceTranslator } from "@t3tools/shared/interfaceLanguage";
import type { useMessages } from "gt-react-native";
import type { ComponentProps } from "react";

import type { SettingsRow } from "../../features/settings/components/SettingsRow";
import type { SettingsPageTarget } from "../../features/settings/components/settings-page-targets";
import type { SettingsSearchRow } from "../../features/settings/settings-search";
import { buildBetterT3SettingsRows } from "./betterT3SettingsRows";

type Row = ComponentProps<typeof SettingsRow> & SettingsSearchRow;

interface Section {
  readonly title?: string;
  readonly rows: readonly Row[];
}

/** Where an upstream row goes in the Better T3 layout. `null` rows are covered by a Better T3 category page. */
const UPSTREAM_ROW_PAGES: Readonly<Record<string, MobileSettingsPage | null>> = {
  account: "account",
  SettingsEnvironments: "environments",
  SettingsNotifications: "notifications",
  SettingsOrganization: null,
  SettingsAppearance: null,
  SettingsFollowUp: null,
  SettingsVoice: null,
  SettingsThreadRows: "thread-rows",
  SettingsNavigation: "navigation-tabs",
  SettingsKeyboard: "keyboard",
  SettingsProviderAccounts: "providers",
  SettingsThreads: "threads",
  SettingsScheduledTasks: "scheduled-tasks",
  SettingsProjectOverview: "projects",
  SettingsEnvironmentSourceControl: "source-control",
  SettingsWorktrees: "worktrees",
  SettingsEnvironmentMaintenance: "maintenance",
  SettingsLabs: "labs",
  SettingsAbout: "about",
  SettingsArchive: "archive",
};

export interface BetterT3SettingsContext {
  /** Translated where `useGT` is in scope, so the catalog scanner sees every string. */
  readonly labels: Readonly<
    Record<
      | "connections"
      | "code"
      | "notifications"
      | "projectOverview"
      | "projectScripts"
      | "apps"
      | "manageExtensions"
      | "statistics"
      | "costs"
      | "tokens"
      | "limits"
      | "secrets"
      | "updateEverything"
      | "serverDiagnostics",
      string
    >
  >;
  readonly resolve: ReturnType<typeof useMessages>;
  readonly translate: InterfaceTranslator["message"];
  readonly noServerTargets: boolean;
  /** Set when exactly one environment is selected. */
  readonly environmentId: EnvironmentId | undefined;
  readonly secretsEnabled: boolean;
}

/**
 * Turns upstream's settings sections into the Better T3 layout: upstream rows keep
 * their content and move to their group, fork pages are added. A row this table
 * does not know stays in its own section above the groups.
 */
export function betterT3SettingsSections(
  sections: readonly Section[],
  context: BetterT3SettingsContext,
): Section[] {
  const { labels, resolve, translate, noServerTargets } = context;
  const page = (target: SettingsPageTarget, icon: Row["icon"], label: string): Row => ({
    id: target,
    icon,
    label,
    target,
  });
  const serverPage = (target: SettingsPageTarget, icon: Row["icon"], label: string): Row => ({
    ...page(target, icon, label),
    disabled: noServerTargets,
  });
  const upstream: Partial<Record<MobileSettingsPage, Row>> = {};
  const unplaced = sections.map((section, index) => ({
    ...section,
    rows: section.rows.filter((row) => {
      // The Usage tab is reachable from the Usage group.
      if (index === 0 && section.title === undefined && row.id === "usage") return false;
      if (!Object.hasOwn(UPSTREAM_ROW_PAGES, row.id)) return true;
      const key = UPSTREAM_ROW_PAGES[row.id];
      if (key) upstream[key] = row;
      return false;
    }),
  }));
  const connections = (row: Row): Row => ({ ...row, searchTerms: [labels.connections] });
  const code = (row: Row | undefined): Row | undefined =>
    row ? { ...row, searchTerms: [labels.code] } : undefined;
  const pages: Partial<Record<MobileSettingsPage, Row | undefined>> = {
    ...upstream,
    ...buildBetterT3SettingsRows({
      translate,
      resolve,
      ...(context.environmentId !== undefined ? { environmentId: context.environmentId } : {}),
    }),
    notifications: connections(
      upstream.notifications ?? page("SettingsNotifications", "bell.badge", labels.notifications),
    ),
    account: upstream.account ? connections(upstream.account) : undefined,
    environments: upstream.environments ? connections(upstream.environments) : undefined,
    "agent-settings": serverPage(
      "SettingsAgents",
      "person.2",
      translate("mobile.settings.agentSettings"),
    ),
    projects: code(
      upstream.projects ? { ...upstream.projects, label: labels.projectOverview } : undefined,
    ),
    "source-control": code(upstream["source-control"]),
    diffs: page(
      "SettingsDiffs",
      "chevron.left.forwardslash.chevron.right",
      translate("mobile.prefs.diffs"),
    ),
    worktrees: code(upstream.worktrees),
    scripts: code(serverPage("SettingsProjectScripts", "gearshape", labels.projectScripts)),
    import: page(
      "SettingsProjects",
      "text.bubble",
      translate("settings.application.title.importChats"),
    ),
    apps: serverPage("SettingsApps", "square.grid.2x2", labels.apps),
    extensions: serverPage("SettingsExtensions", "cube", labels.manageExtensions),
    statistics: {
      ...page("SettingsUsage", "chart.bar.xaxis", labels.statistics),
      searchTerms: [labels.costs, labels.tokens, labels.limits],
    },
    devices: serverPage("SettingsDevices", "iphone", translate("mobile.projects.devices.title")),
    ...(context.secretsEnabled
      ? { secrets: serverPage("SettingsSecrets", "lock", labels.secrets) }
      : {}),
    updates: serverPage("SettingsUpdateEverything", "arrow.clockwise", labels.updateEverything),
    diagnostics: serverPage("SettingsServerDiagnostics", "waveform", labels.serverDiagnostics),
  };
  const placed: Partial<Record<MobileSettingsPage, Row>> = {};
  for (const [key, row] of Object.entries(pages)) {
    if (row) placed[key as MobileSettingsPage] = row;
  }
  return [
    ...unplaced.filter((section, index) => index === 0 || section.rows.length > 0),
    ...mobileSettingsSections<Row>(placed, resolve),
  ];
}
