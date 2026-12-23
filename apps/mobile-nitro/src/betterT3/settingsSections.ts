import {
  mobileSettingsSections,
  type MobileSettingsPage,
} from "@t3tools/client-runtime/better-t3-settings-layout";
import { msg, type Msg } from "gt-i18n";

interface SettingsRow<Open> {
  readonly id: string;
  readonly icon: string;
  readonly title: string;
  readonly terms?: ReadonlyArray<string | Msg>;
  readonly detail?: string;
  readonly disabled?: boolean;
  readonly open: Open;
}

interface SettingsSection<Open> {
  readonly title?: string;
  readonly rows: ReadonlyArray<SettingsRow<Open>>;
}

const PAGE_TITLES: Partial<Record<MobileSettingsPage, string>> = {
  general: msg("Language & behavior"),
  appearance: msg("Theme & text"),
  chat: msg("Messages & feedback"),
  projects: msg("Project overview"),
};

// A page keeps the name of the group it had before, so a search for that name still finds it.
const FORMER_GROUP: Partial<Record<MobileSettingsPage, string>> = {
  account: msg("Connections"),
  environments: msg("Connections"),
  notifications: msg("Connections"),
  projects: msg("Code"),
  "source-control": msg("Code"),
  worktrees: msg("Code"),
};

const PAGES: ReadonlySet<string> = new Set<MobileSettingsPage>([
  "account",
  "environments",
  "notifications",
  "general",
  "appearance",
  "thread-rows",
  "navigation-tabs",
  "chat",
  "keyboard",
  "voice",
  "providers",
  "threads",
  "scheduled-tasks",
  "projects",
  "source-control",
  "worktrees",
  "maintenance",
  "labs",
  "about",
  "archive",
]);

const isPage = (id: string): id is MobileSettingsPage => PAGES.has(id);

/**
 * Regroups the settings list into the Better T3 groups. Usage and extensions always have a page
 * of their own, so their tabs never show in the overflow rows.
 */
export function betterT3SettingsSections<Open>(
  sections: ReadonlyArray<SettingsSection<Open>>,
  input: {
    readonly m: Parameters<typeof mobileSettingsSections>[1];
    readonly extensions: { readonly icon: string; readonly open: Open };
    readonly statistics: { readonly icon: string; readonly open: Open };
  },
): ReadonlyArray<SettingsSection<Open>> {
  const m = input.m;
  const overflowRows: Array<SettingsRow<Open>> = [];
  const pages: Partial<Record<MobileSettingsPage, SettingsRow<Open>>> = {};
  const unplaced: Array<SettingsSection<Open>> = [];
  for (const section of sections) {
    const rest: Array<SettingsRow<Open>> = [];
    for (const row of section.rows) {
      if (row.id.startsWith("overflow-")) {
        if (row.id !== "overflow-usage" && row.id !== "overflow-extensions") overflowRows.push(row);
      } else if (isPage(row.id)) {
        const title = PAGE_TITLES[row.id];
        const former = FORMER_GROUP[row.id];
        pages[row.id] = {
          ...row,
          ...(title === undefined ? {} : { title: m(title) }),
          ...(former === undefined ? {} : { terms: [former, ...(row.terms ?? [])] }),
        };
      } else {
        rest.push(row);
      }
    }
    if (rest.length > 0) unplaced.push({ ...section, rows: rest });
  }
  pages.extensions = {
    id: "overflow-extensions",
    icon: input.extensions.icon,
    title: m(msg("Manage extensions")),
    open: input.extensions.open,
  };
  pages.statistics = {
    id: "overflow-usage",
    icon: input.statistics.icon,
    title: m(msg("Costs, tokens & limits")),
    terms: [msg("Costs"), msg("Tokens"), msg("Limits")],
    open: input.statistics.open,
  };
  return [{ rows: overflowRows }, ...mobileSettingsSections(pages, m), ...unplaced];
}
