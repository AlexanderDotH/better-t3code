import {
  NAVIGATION_ENTRY_LABELS,
  OPTIONAL_NAVIGATION_ENTRIES,
} from "@t3tools/client-runtime/navigation-entries";
import { msg, T, useGT, useMessages, Var } from "gt-react";
import { BlocksIcon, ChartNoAxesColumnIcon, ChevronDownIcon, PuzzleIcon } from "lucide-react";
import {
  SIDEBAR_NAVIGATION_ENTRIES,
  useHiddenNavigationEntries,
} from "../../hooks/useHiddenNavigationEntries";
import { IssueGlyph } from "../issue/issuePresentation";
import { PullRequestGlyph } from "../pullRequest/pullRequestIcons";
import { Button } from "../ui/button";
import { Menu, MenuCheckboxItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { SettingResetButton, SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

const NAVIGATION_ENTRY_ICONS = {
  pullRequests: PullRequestGlyph.pullRequest,
  issues: IssueGlyph.issue,
  usage: ChartNoAxesColumnIcon,
  apps: PuzzleIcon,
  extensions: BlocksIcon,
} as const;

const labels = {
  ...NAVIGATION_ENTRY_LABELS,
  apps: msg({ context: "sidebar section, saved agent apps" })`Apps`,
  extensions: msg("Extensions"),
};

export function SidebarNavigationSettings({ betterT3 = false }: { betterT3?: boolean }) {
  const gt = useGT();
  const m = useMessages();
  const setting = useSearchableSetting();
  const [hidden, setHidden] = useHiddenNavigationEntries();
  const entries: readonly (typeof SIDEBAR_NAVIGATION_ENTRIES)[number][] = betterT3
    ? SIDEBAR_NAVIGATION_ENTRIES
    : OPTIONAL_NAVIGATION_ENTRIES;
  const visibleCount = entries.filter((entry) => !hidden.includes(entry)).length;
  return (
    <SettingsRow
      {...setting(betterT3 ? "better-t3-sidebar-icons" : "navigation-entries")}
      devicePreference
      description={
        <T>
          Choose which links appear in the sidebar. Settings always stays visible. Saved on this
          device.
        </T>
      }
      resetAction={
        visibleCount < entries.length ? (
          <SettingResetButton
            ariaLabel={gt`Show all navigation entries`}
            onClick={() =>
              setHidden((current) => current.filter((entry) => !entries.includes(entry)))
            }
          />
        ) : null
      }
      control={
        <Menu>
          <MenuTrigger
            render={
              <Button
                variant="outline"
                size="sm"
                className="w-full justify-between sm:w-44"
                aria-label={gt`Navigation entries: ${{ enabled: visibleCount }} of ${{ total: entries.length }} on`}
              />
            }
          >
            <T>
              <Var>{visibleCount}</Var> of <Var>{entries.length}</Var> on
            </T>
            <ChevronDownIcon aria-hidden />
          </MenuTrigger>
          <MenuPopup align="end">
            {entries.map((entry) => {
              const Icon = NAVIGATION_ENTRY_ICONS[entry];
              const label = m(labels[entry]);
              return (
                <MenuCheckboxItem
                  key={entry}
                  indicatorPlacement="end"
                  checked={!hidden.includes(entry)}
                  onCheckedChange={(checked) =>
                    setHidden((current) =>
                      checked ? current.filter((value) => value !== entry) : [...current, entry],
                    )
                  }
                >
                  <span className="flex items-center gap-2">
                    <Icon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
                    <span>{label}</span>
                  </span>
                </MenuCheckboxItem>
              );
            })}
          </MenuPopup>
        </Menu>
      }
    />
  );
}
