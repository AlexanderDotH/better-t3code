import { createNativeStackScreen } from "@react-navigation/native-stack";
import { msg, type Msg } from "gt-react-native";

import { AgentUiFullscreenScreen } from "../features/agent-ui/AgentUiFullscreenScreen";
import { ExtensionsRouteScreen } from "../features/extensions/ExtensionsRouteScreen";
import { AgentAppsRouteScreen } from "../features/agent-apps/AgentAppsRouteScreen";
import { AgentAppRouteScreen } from "../features/agent-apps/AgentAppRouteScreen";
import { AgentAppManageRouteScreen } from "../features/agent-apps/AgentAppManageRouteScreen";
import { SettingsSecretsRouteScreen } from "../features/settings/SettingsSecretsRouteScreen";
import { SettingsVaultRouteScreen } from "../features/settings/SettingsVaultRouteScreen";
import { SettingsProjectScriptsRouteScreen } from "../features/settings/SettingsProjectScriptsRouteScreen";
import { SettingsDevicesRouteScreen } from "../features/settings/SettingsDevicesRouteScreen";
import { SettingsAgentEnvironmentsRouteScreen } from "../features/settings/SettingsAgentEnvironmentsRouteScreen";
import { SettingsProjectsRouteScreen } from "../features/settings/SettingsProjectsRouteScreen";
import {
  SettingsBetterT3CategoryRouteScreen,
  SettingsBetterT3RouteScreen,
} from "../features/settings/SettingsBetterT3RouteScreen";
import { SettingsBetterT3ResourceDiagnosticsRouteScreen } from "../features/settings/SettingsBetterT3ResourceDiagnosticsRouteScreen";
import { SettingsBetterT3TranscriptPortabilityRouteScreen } from "../features/settings/SettingsBetterT3TranscriptPortabilityRouteScreen";
import { SettingsDiffsRouteScreen } from "../features/settings/SettingsDiffsRouteScreen";
import { SettingsUpdateEverythingRouteScreen } from "../features/updates/SettingsUpdateEverythingRouteScreen";
import { SettingsServerDiagnosticsRouteScreen } from "../features/diagnostics/SettingsServerDiagnosticsRouteScreen";
import { ProjectKnowledgeRouteScreen } from "../features/project-knowledge/ProjectKnowledgeRouteScreen";
import { ProjectGitWorkbenchScreen } from "../features/threads/git/ProjectGitWorkbenchScreen";
import { modalRoute, pageRoute } from "../features/layout/route-options";

const settingsPage = () => pageRoute({ itemStyle: "standard" });

/** Titles of the fork's routes, and the fork's names for upstream's settings pages. */
export const BETTER_T3_ROUTE_TITLES: Readonly<Record<string, string | Msg>> = {
  SettingsSecrets: msg("Secrets"),
  SettingsVault: msg("1Password Vault"),
  SettingsProjectScripts: msg("Project scripts"),
  SettingsDevices: msg("Devices"),
  SettingsAgents: msg("Agents"),
  SettingsBetterT3: msg("Better T3"),
  SettingsBetterT3ResourceDiagnostics: msg("Resource diagnostics"),
  SettingsBetterT3TranscriptPortability: msg("Transcript portability"),
  SettingsDiffs: msg("Diffs"),
  SettingsUpdateEverything: msg("Update everything"),
  SettingsServerDiagnostics: msg("Server diagnostics"),
  ProjectKnowledge: msg("Project knowledge"),
  SettingsAppearance: msg("Theme & text"),
  SettingsProjectGrouping: msg("Language & behavior"),
  SettingsOrganization: msg("Language & behavior"),
  SettingsProjectOverview: msg("Project overview"),
  SettingsFollowUp: msg("Messages & feedback"),
  SettingsUsage: msg("Costs, tokens & limits"),
  SettingsExtensions: msg("Manage extensions"),
  SettingsApps: msg({ context: "page title, list of saved agent apps" })`Apps`,
  SettingsAgentApp: msg({ context: "one saved agent app" })`App`,
  SettingsAgentAppManage: msg({
    context: "page title, settings of one saved agent app",
  })`Manage app`,
};

export const BETTER_T3_SETTINGS_SCREENS = {
  SettingsSecrets: createNativeStackScreen({
    screen: SettingsSecretsRouteScreen,
    linking: "settings/secrets",
    options: settingsPage(),
  }),
  SettingsVault: createNativeStackScreen({
    screen: SettingsVaultRouteScreen,
    linking: "settings/vault",
    options: settingsPage(),
  }),
  SettingsProjectScripts: createNativeStackScreen({
    screen: SettingsProjectScriptsRouteScreen,
    linking: "settings/project-scripts",
    options: settingsPage(),
  }),
  SettingsDevices: createNativeStackScreen({
    screen: SettingsDevicesRouteScreen,
    linking: "settings/devices",
    options: settingsPage(),
  }),
  SettingsAgents: createNativeStackScreen({
    screen: SettingsAgentEnvironmentsRouteScreen,
    options: settingsPage(),
  }),
  SettingsProjects: createNativeStackScreen({
    screen: SettingsProjectsRouteScreen,
    options: settingsPage(),
  }),
  SettingsBetterT3: createNativeStackScreen({
    screen: SettingsBetterT3RouteScreen,
    options: settingsPage(),
  }),
  SettingsBetterT3Category: createNativeStackScreen({
    screen: SettingsBetterT3CategoryRouteScreen,
    options: settingsPage(),
  }),
  SettingsBetterT3ResourceDiagnostics: createNativeStackScreen({
    screen: SettingsBetterT3ResourceDiagnosticsRouteScreen,
    options: settingsPage(),
  }),
  SettingsBetterT3TranscriptPortability: createNativeStackScreen({
    screen: SettingsBetterT3TranscriptPortabilityRouteScreen,
    options: settingsPage(),
  }),
  SettingsDiffs: createNativeStackScreen({
    screen: SettingsDiffsRouteScreen,
    linking: "settings/diffs",
    options: settingsPage(),
  }),
  SettingsUpdateEverything: createNativeStackScreen({
    screen: SettingsUpdateEverythingRouteScreen,
    linking: "settings/update-everything",
    options: settingsPage(),
  }),
  SettingsServerDiagnostics: createNativeStackScreen({
    screen: SettingsServerDiagnosticsRouteScreen,
    linking: "settings/server-diagnostics",
    options: settingsPage(),
  }),
  SettingsExtensions: createNativeStackScreen({
    screen: ExtensionsRouteScreen,
    linking: "settings/extensions",
    options: settingsPage(),
  }),
  SettingsApps: createNativeStackScreen({
    screen: AgentAppsRouteScreen,
    linking: "settings/apps",
    options: settingsPage(),
  }),
  SettingsAgentApp: createNativeStackScreen({
    screen: AgentAppRouteScreen,
    linking: "settings/apps/:environmentId/:appId",
    options: settingsPage(),
  }),
  SettingsAgentAppManage: createNativeStackScreen({
    screen: AgentAppManageRouteScreen,
    linking: "settings/apps/:environmentId/:appId/manage",
    options: settingsPage(),
  }),
};

export const BETTER_T3_ROOT_SCREENS = {
  // Params name an in-memory block, so there is no deep link to it.
  AgentUiFullscreen: createNativeStackScreen({
    screen: AgentUiFullscreenScreen,
    options: modalRoute({ header: "solid" }),
  }),
  ProjectKnowledge: createNativeStackScreen({
    screen: ProjectKnowledgeRouteScreen,
    options: pageRoute({ header: "none" }),
  }),
  ProjectGitWorkbench: createNativeStackScreen({
    screen: ProjectGitWorkbenchScreen,
    options: pageRoute({ header: "none" }),
  }),
};
