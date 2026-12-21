import { mobileSettingsSections } from "@t3tools/client-runtime/better-t3-settings-layout";
import { overflowNavigationTabs } from "../layout/workspace/navigation-tab-order";
import {
  NAVIGATION_TAB_ICONS,
  WORKSPACE_TAB_LABELS,
  useNavigationTabOrder,
  useHiddenNavigationTabs,
} from "../layout/workspace/navigation-tabs";
import { currentWorkspaceSelections } from "../layout/workspace/workspace-selection-store";
import { rememberedSettingsPage } from "../layout/workspace/workspace-tab-navigation";
import { useSelectWorkspaceTab } from "../layout/workspace/useSelectWorkspaceTab";
import {
  useWorkspaceTabControls,
  useWorkspaceTabsSelector,
} from "../layout/workspace/WorkspaceTabsContext";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { EmptyState } from "../../components/ui/EmptyState";
import { useAuth, useUser } from "@clerk/expo";
import { useNavigation, useNavigationState } from "@react-navigation/native";
import { use, type ComponentProps } from "react";
import { Platform, View } from "react-native";
import { useNativeColumnLayoutMetrics } from "../../native/native-layout-metrics";
import { deriveProjectGroupLabel } from "@t3tools/client-runtime/state/project-grouping";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { hasCloudPublicConfig } from "../cloud/publicConfig";
import { useAdaptiveWorkspaceLayout } from "../layout/adaptive-workspace-context";
import { useSavedRemoteConnections } from "../../state/use-remote-environment-registry";
import { SettingsRow } from "./components/SettingsRow";
import { SettingsSection, SettingsSidebarContext } from "./components/SettingsSection";
import { SettingsScreen } from "./components/SettingsScreen";
import { settingsIndexRowId, type SettingsPageTarget } from "./components/settings-page-targets";
import { useMobileInterfaceTranslator } from "../../localization/useMobileInterfaceTranslator";
import { buildBetterT3SettingsRows } from "./SettingsRouteScreen.logic";
import { isMobileSecretsFeatureEnabled } from "./secret-provider-settings";
import { useSettingsEnvironmentMenu } from "./components/SettingsEnvironmentFilterHeader";
import { useSettingsEnvironmentFilter } from "./settings-environment-filter";
import { filterSettingsSections, type SettingsSearchRow } from "./settings-search";
import { usePaneRole } from "../../components/ui/Pane";
import { useGT, useMessages } from "gt-react-native";

export function SettingsRouteScreen() {
  const list = useSettingsListPlacement();
  return <SettingsListScreen sidebar={list.sidebar} selected={list.selected} />;
}

/** The Settings list inside a workspace shell that draws its bar, title and search itself. */
export function WorkspaceSettingsList() {
  const list = useSettingsListPlacement();
  return (
    <SettingsSidebarContext value={list.sidebar ? { selected: list.selected } : null}>
      <View className="flex-1 bg-screen">
        <SettingsListContent />
      </View>
    </SettingsSidebarContext>
  );
}

function useSettingsListPlacement() {
  const sidebar = usePaneRole() === "sidebar";
  // The page open beside the list: the route right above the Settings tab's route. While
  // another tab is open this list stays mounted, hidden, and must keep showing the page Settings
  // reopens on; otherwise returning shows it unselected for a frame before the page arrives.
  const selected = useNavigationState((state) => {
    const list = state.routes.findIndex((route) => route.name === "Settings");
    return list < 0
      ? rememberedSettingsPage(currentWorkspaceSelections())
      : settingsIndexRowId(state.routes[list + 1]);
  });
  return { sidebar, selected };
}

function SettingsListContent() {
  return hasCloudPublicConfig() ? <ConfiguredSettingsRouteScreen /> : <SettingsList />;
}

export function SettingsListScreen(props: {
  readonly sidebar: boolean;
  readonly selected: string | null;
}) {
  const gt = useGT();
  const workspace = useWorkspaceTabControls();
  const settingsQuery = useWorkspaceTabsSelector((state) => state.tabs.settings.query);
  const environmentMenu = useSettingsEnvironmentMenu();
  return (
    <SettingsSidebarContext value={props.sidebar ? { selected: props.selected } : null}>
      <View className="flex-1 bg-screen">
        <SettingsScreen
          title={gt`Settings`}
          workspaceRoot={props.sidebar}
          menus={[environmentMenu]}
          search={
            workspace
              ? {
                  value: settingsQuery ?? "",
                  onChangeText: (query) =>
                    workspace.dispatch({ type: "query", tab: "settings", query }),
                  placeholder: gt`Search settings`,
                }
              : undefined
          }
        >
          <SettingsListContent />
        </SettingsScreen>
      </View>
    </SettingsSidebarContext>
  );
}

type SettingsListRow = ComponentProps<typeof SettingsRow> & SettingsSearchRow;

interface SettingsListSection {
  readonly title?: string;
  readonly rows: readonly SettingsListRow[];
}

function ConfiguredSettingsRouteScreen() {
  const gt = useGT();
  const navigation = useNavigation();
  const { isLoaded, isSignedIn } = useAuth({ treatPendingAsSignedOut: false });
  const { user } = useUser();
  const accountLabel = !isLoaded
    ? gt`Checking`
    : !isSignedIn
      ? gt`Sign in`
      : (user?.primaryEmailAddress?.emailAddress ?? gt`Signed in`);

  return (
    <SettingsList
      account={{
        id: "account",
        icon: "person.crop.circle",
        label: gt`T3 Account`,
        value: accountLabel,
        disabled: !isLoaded,
        searchTerms: [gt`Connections`],
        onPress: () => navigation.navigate("SettingsAuth"),
      }}
    />
  );
}

function SettingsList(props: { readonly account?: SettingsListRow }) {
  const gt = useGT();
  const m = useMessages();
  // UIKit's scroll-edge material takes the scroll view's own color; like the chat list, match
  // the sidebar's surface so the bar doesn't darken over content at rest.
  // Grouped cards only lift off the screen surface; the drawer is as dark as they are.
  const listSurface = use(SettingsSidebarContext) ? "bg-drawer" : "bg-screen";
  const insets = useSafeAreaInsets();
  // UIKit insets the scroll view by its column's safe area, which this context can report as 0.
  const bottomSafeArea = useNativeColumnLayoutMetrics()?.safeArea.bottom ?? insets.bottom;
  const workspace = useWorkspaceTabControls();
  const query = useWorkspaceTabsSelector((state) => state.tabs.settings.query) ?? "";
  const overflowRows = useOverflowRows();
  const indexSections = useSettingsIndexSections(props.account);
  const sections = filterSettingsSections([{ rows: overflowRows }, ...indexSections], query, m);

  return (
    <View collapsable={false} className="flex-1">
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        className={`flex-1 ${listSurface}`}
        contentContainerClassName="gap-4 px-5 pt-4"
        contentContainerStyle={{
          // The workspace's clearance keeps the last row above its search field and keyboard.
          paddingBottom:
            Platform.OS === "ios"
              ? Math.max(Math.max(bottomSafeArea, 18) + 18, workspace?.bottomClearance ?? 0) -
                bottomSafeArea
              : Math.max(Math.max(insets.bottom, 18) + 18, workspace?.bottomClearance ?? 0),
        }}
      >
        {sections.length ? (
          sections.map((section, index) => (
            <SettingsSection key={section.title ?? `untitled-${index}`} title={section.title}>
              {section.rows.map(({ id, searchTerms: _searchTerms, ...row }) => (
                <SettingsRow key={id} {...row} />
              ))}
            </SettingsSection>
          ))
        ) : (
          <EmptyState
            variant="plain"
            title={gt`No results`}
            detail={gt`No settings match “${{ query: query.trim() }}”.`}
          />
        )}
      </ScrollView>
    </View>
  );
}

function useSettingsIndexSections(account: SettingsListRow | undefined): SettingsListSection[] {
  const { savedConnectionsById } = useSavedRemoteConnections();
  const resolve = useMessages();
  const gt = useGT();
  const translator = useMobileInterfaceTranslator();
  const { selectedTargets, projectGroups, selectedProjectKey } = useSettingsEnvironmentFilter();
  const noServerTargets = selectedTargets.length === 0;
  const selectedProject = projectGroups.find((group) => group.key === selectedProjectKey);
  const scopedProjectMembers =
    selectedProject?.members
      .map((member) => member.project)
      .filter((project) =>
        selectedTargets.some((target) => target.environmentId === project.environmentId),
      ) ?? [];
  const projectLabel =
    selectedProject && scopedProjectMembers.length > 0
      ? deriveProjectGroupLabel({
          groupKey: selectedProject.key,
          representative: scopedProjectMembers[0]!,
          members: scopedProjectMembers,
        })
      : (selectedProject?.label ?? gt`Unavailable project`);
  const page = (
    target: SettingsPageTarget,
    icon: SettingsListRow["icon"],
    label: string,
    extra?: Pick<SettingsListRow, "disabled" | "value">,
  ): SettingsListRow => ({ id: target, icon, label, target, ...extra });
  const serverPage = (target: SettingsPageTarget, icon: SettingsListRow["icon"], label: string) =>
    page(target, icon, label, { disabled: noServerTargets });
  const codePage = (row: SettingsListRow) => ({ ...row, searchTerms: [gt`Code`] });
  return mobileSettingsSections<SettingsListRow>(
    {
      ...buildBetterT3SettingsRows({
        translate: translator.message,
        resolve,
        ...(selectedTargets.length === 1
          ? { environmentId: selectedTargets[0]!.environmentId }
          : {}),
      }),
      notifications: {
        ...page("SettingsNotifications", "bell.badge", gt`Notifications`),
        searchTerms: [gt`Connections`],
      },
      ...(account ? { account } : {}),
      environments: {
        ...page("SettingsEnvironments", "desktopcomputer", gt`Environments`),
        value: String(Object.keys(savedConnectionsById).length),
        valuePosition: "trailing",
        searchTerms: [gt`Connections`],
      },
      "thread-rows": page("SettingsThreadRows", "text.alignleft", gt`Thread rows`),
      "navigation-tabs": page("SettingsNavigation", "line.3.horizontal", gt`Navigation tabs`),
      keyboard: page("SettingsKeyboard", "keyboard", gt`Keyboard`),
      providers: serverPage("SettingsProviderAccounts", "person.crop.circle", gt`Providers`),
      threads: serverPage("SettingsThreads", "text.bubble", gt`Threads`),
      "agent-settings": serverPage(
        "SettingsAgents",
        "person.2",
        translator.message("mobile.settings.agentSettings"),
      ),
      "scheduled-tasks": page("SettingsScheduledTasks", "clock", gt`Scheduled tasks`),
      projects: codePage(
        page(
          "SettingsProjectOverview",
          "folder",
          gt`Project overview`,
          selectedProjectKey !== null ? { value: projectLabel } : undefined,
        ),
      ),
      "source-control": codePage(
        serverPage(
          "SettingsEnvironmentSourceControl",
          "arrow.triangle.branch",
          gt`Source control & issues`,
        ),
      ),
      diffs: page(
        "SettingsDiffs",
        "chevron.left.forwardslash.chevron.right",
        translator.message("mobile.prefs.diffs"),
      ),
      worktrees: codePage(serverPage("SettingsWorktrees", "square.on.square", gt`Worktrees`)),
      scripts: codePage(serverPage("SettingsProjectScripts", "gearshape", gt`Project scripts`)),
      import: page(
        "SettingsProjects",
        "text.bubble",
        translator.message("settings.application.title.importChats"),
      ),
      apps: serverPage(
        "SettingsApps",
        "square.grid.2x2",
        gt({ context: "settings row, list of saved agent apps" })`Apps`,
      ),
      extensions: serverPage("SettingsExtensions", "cube", gt`Manage extensions`),
      statistics: {
        ...page("SettingsUsage", "chart.bar.xaxis", gt`Costs, tokens & limits`),
        searchTerms: [gt`Costs`, gt`Tokens`, gt`Limits`],
      },
      devices: serverPage(
        "SettingsDevices",
        "iphone",
        translator.message("mobile.projects.devices.title"),
      ),
      ...(isMobileSecretsFeatureEnabled
        ? { secrets: serverPage("SettingsSecrets", "lock", gt`Secrets`) }
        : {}),
      maintenance: serverPage("SettingsEnvironmentMaintenance", "arrow.clockwise", gt`Maintenance`),
      labs: page("SettingsLabs", "flask", gt`Labs`),
      about: page("SettingsAbout", "info.circle", gt`About`),
      updates: serverPage("SettingsUpdateEverything", "arrow.clockwise", gt`Update everything`),
      diagnostics: serverPage("SettingsServerDiagnostics", "waveform", gt`Server diagnostics`),
      archive: page("SettingsArchive", "archivebox", gt`Archive`),
    },
    resolve,
  );
}

function useOverflowRows(): SettingsListRow[] {
  const m = useMessages();
  const order = useNavigationTabOrder();
  const hidden = useHiddenNavigationTabs();
  const { layout } = useAdaptiveWorkspaceLayout();
  const tabs =
    Platform.OS === "android" && layout.usesSplitView ? [] : overflowNavigationTabs(order, hidden);
  const selectTab = useSelectWorkspaceTab();
  return tabs
    .filter((tab) => tab !== "usage")
    .map((tab) => ({
      id: tab,
      icon: NAVIGATION_TAB_ICONS[tab],
      label: m(WORKSPACE_TAB_LABELS[tab]),
      onPress: () => selectTab(tab),
    }));
}
