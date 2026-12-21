import { SettingReset } from "./components/SettingReset";
import { SliderRow } from "../../components/ui/SliderRow";
import { useGT, useMessages } from "gt-react-native";
import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  MIN_ANIMATION_SPEED,
  MAX_ANIMATION_SPEED,
  AuthProvidersManageScope,
  AuthSettingsWriteScope,
  BETTER_T3_FEATURE_REGISTRY,
  DEFAULT_CLEAN_BETTER_T3_SETTINGS_V1,
  DEFAULT_CLIENT_SETTINGS,
  DEFAULT_REPLY_PRESENTATION,
  DEFAULT_SERVER_SETTINGS,
  DEFAULT_SIDEBAR_PROJECT_SORT_ORDER,
  DEFAULT_SIDEBAR_THREAD_SORT_ORDER,
  isManagedSettingPath,
  resolveBetterT3FeatureFlag,
  type BetterT3FeatureId,
  type BetterT3FeatureSection,
  type BetterT3SwitchFeatureId,
  EnvironmentId,
  ReplyPresentation,
  type ExecutionEnvironmentCapabilities,
  type ModelSelection,
  type OnePasswordVaultSettings,
  type OnePasswordVaultSettingsPatch,
  type ProjectId,
  type ServerSettingsPatch,
  type SidebarThreadSortOrder,
  type SidebarProjectSortOrder,
} from "@t3tools/contracts";
import {
  INTERFACE_MESSAGE_KEYS,
  type InterfaceMessageKey,
  type InterfaceTranslator,
} from "@t3tools/shared/interfaceLanguage";
import { stripAutoReasoning } from "@t3tools/shared/model";
import { prepareBetterT3StatusModel } from "@t3tools/client-runtime/better-t3-status";
import {
  onePasswordVaultStatusView,
  parseOnePasswordAccountDraft,
} from "@t3tools/client-runtime/one-password-vault";
import { buildBetterT3SettingsPreviewModel } from "@t3tools/client-runtime/better-t3-settings-preview";
import { BetterT3FeaturePreview } from "./BetterT3FeaturePreview";
import { useAppearancePreferences } from "./appearance/AppearancePreferencesProvider";
import {
  REASONING_DISPLAY_MODES,
  reasoningDisplayModeFlags,
  type ReasoningDisplayMode,
} from "@t3tools/client-runtime/chat-presentation";
import { resolveMobileReasoningDisplayMode } from "../../lib/threadReasoning";
import {
  BETTER_T3_SETTINGS_CATEGORY_IDS,
  type BetterT3SettingsCategoryId,
} from "@t3tools/client-runtime/better-t3-settings-layout";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { AsyncResult } from "effect/reactivity";
import { Fragment, useMemo, useState, type ReactNode } from "react";
import {
  Alert,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  useWindowDimensions,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";

import {
  AndroidScreenScaffold,
  ScreenScaffoldScrollView,
} from "../../components/AndroidScreenScaffold";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { useEnvironments } from "../../state/environments";
import { useProjects } from "../../state/entities";
import { useEnvironmentQuery } from "../../state/query";
import { mobilePreferencesAtom, updateMobilePreferencesAtom } from "../../state/preferences";
import { serverEnvironment } from "../../state/server";
import { agentSettingsEnvironment } from "../../state/agent-settings";
import { onePasswordVaultEnvironment } from "../../state/onePasswordVault";
import { readEnvironmentScope, useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { ConnectionFormField } from "../connection/ConnectionFormField";
import { SettingsSection } from "./components/SettingsSection";
import { useSettingsEnvironmentFilter } from "./settings-environment-filter";
import { mobileCategoryLabel } from "./SettingsRouteScreen.logic";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";
import { ToolsBoardEntry } from "./tools-board/ToolsBoardEntry";
import { ModelSelectionModal, modelSelectionLabel } from "./SettingsAgentEnvironmentsRouteScreen";
import { useMobileInterfaceTranslator } from "../../localization/useMobileInterfaceTranslator";
import { BETTER_T3_CATEGORY_ICONS } from "./better-t3-category-icons";
import { NativeStackScreenOptions } from "../../native/StackHeader";
import { AutoSettleSettingsRows } from "./AutoSettleSettingsRows";
import { HiddenProjectsSettings } from "./HiddenProjectsSettings";
import { ContextWindowMeterSettingsPreview } from "./ContextWindowMeterSettingsPreview";
import { resolveMobileThreadListLayout } from "./appearance/threadListAppearance";
import {
  mobileGitWorkbenchCanActivate,
  mobileGitWorkbenchStatusMessageKey,
  resolveMobileGitWorkbenchAvailability,
} from "../threads/git/mobile-git-workbench";
import {
  buildMobileBetterT3Categories,
  createMobileBetterT3DeviceControlPatch,
  createMobileBetterT3DevicePreferencePatch,
  createMobileBetterT3EnvironmentControlPatch,
  createMobileBetterT3EnvironmentPatch,
  mobileBetterT3ResetValue,
  mobileBetterT3PreparedStatusDetail,
  mobileBetterT3PreparedStatusInput,
  mobileBetterT3PreparedStatusMessageKey,
  mobileLifecycleReceiptFromWelcome,
  mobileBetterT3SurfaceForWidth,
  resolveMobileBetterT3Destination,
  resolveMobileBetterT3EnvironmentTarget,
  resolveMobileBetterT3ProjectSelection,
  type MobilePreparedStatusInput,
  type MobileBetterT3Control,
} from "./better-t3-settings";

const MESSAGE_KEYS = new Set<string>(INTERFACE_MESSAGE_KEYS);

function messageKey(value: string, fallback: InterfaceMessageKey): InterfaceMessageKey {
  return MESSAGE_KEYS.has(value) ? (value as InterfaceMessageKey) : fallback;
}

const SECTION_ICONS: Readonly<Record<BetterT3FeatureSection, AppSymbolName>> = {
  "agent-workflows": "brain",
  "chat-layout": "rectangle.split.3x1",
  composer: "square.and.pencil",
  "workspace-source-control": "arrow.triangle.branch",
  "voice-synchronization": "waveform",
  "knowledge-automation": "point.3.connected.trianglepath.dotted",
  "resource-protection": "memorychip",
  "integration-status": "checkmark.circle",
};

const FALLBACK_CAPABILITIES: ExecutionEnvironmentCapabilities = {
  repositoryIdentity: false,
  midChatProviderSwitching: false,
};

type BetterT3SettingsNavigation = NativeStackNavigationProp<{
  SettingsBetterT3Category: {
    readonly category: BetterT3SettingsCategoryId;
    readonly environmentId?: EnvironmentId;
  };
  GitOverview: { readonly environmentId: string; readonly threadId: string };
  ProjectGitWorkbench: {
    readonly environmentId: string;
    readonly cwd: string;
    readonly projectName?: string;
  };
  SettingsAgents: undefined;
  SettingsAppearance: undefined;
  SettingsBetterT3ResourceDiagnostics: { readonly environmentId: EnvironmentId };
  SettingsBetterT3TranscriptPortability: { readonly environmentId: EnvironmentId };
  SettingsEnvironments: undefined;
  SettingsProjects: undefined;
  SettingsVault: { readonly environmentId?: EnvironmentId } | undefined;
}>;

type BetterT3ChoiceValue = string | number | boolean | null;

interface BetterT3Choice<T extends BetterT3ChoiceValue> {
  readonly value: T;
  readonly label: string;
  readonly description?: string;
}

function BetterT3ChoiceModal<T extends BetterT3ChoiceValue>(props: {
  readonly title: string;
  readonly visible: boolean;
  readonly current: T;
  readonly choices: ReadonlyArray<BetterT3Choice<T>>;
  readonly onClose: () => void;
  readonly onSelect: (value: T) => void;
}) {
  const translator = useMobileInterfaceTranslator();
  const insets = useSafeAreaInsets();
  return (
    <Modal animationType="slide" presentationStyle="pageSheet" visible={props.visible}>
      <View
        className="flex-1 bg-sheet"
        // Android ignores pageSheet and draws the modal edge to edge under the status bar.
        style={{ paddingTop: Platform.OS === "android" ? insets.top : 0 }}
      >
        <View className="flex-row items-center border-b border-border px-5 py-4">
          <Text className="flex-1 text-xl font-t3-semibold text-foreground">{props.title}</Text>
          <Pressable accessibilityRole="button" className="px-2 py-1" onPress={props.onClose}>
            <Text className="text-base font-t3-medium text-foreground">
              {translator.message("common.done")}
            </Text>
          </Pressable>
        </View>
        <ScrollView className="flex-1" contentContainerClassName="px-5 py-4">
          <View className="overflow-hidden rounded-[24px] bg-card">
            {props.choices.map((choice, index) => {
              const selected = Object.is(choice.value, props.current);
              return (
                <Pressable
                  key={String(choice.value)}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: selected }}
                  className={
                    index === 0
                      ? "flex-row items-center gap-3 px-4 py-3"
                      : "flex-row items-center gap-3 border-t border-border-subtle px-4 py-3"
                  }
                  onPress={() => {
                    props.onSelect(choice.value);
                    props.onClose();
                  }}
                >
                  <View className="flex-1 gap-1">
                    <Text className="text-base text-foreground">{choice.label}</Text>
                    {choice.description ? (
                      <Text className="text-sm leading-normal text-foreground-muted">
                        {choice.description}
                      </Text>
                    ) : null}
                  </View>
                  {selected ? (
                    <SymbolView
                      name="checkmark"
                      size={17}
                      tintColorClassName="accent-icon"
                      type="monochrome"
                      weight="semibold"
                    />
                  ) : null}
                </Pressable>
              );
            })}
          </View>
        </ScrollView>
      </View>
    </Modal>
  );
}

function BetterT3ActionRow(props: {
  readonly control: MobileBetterT3Control;
  readonly disabled?: boolean;
  readonly label: string;
  readonly description?: string;
  readonly status?: string;
  readonly onPress: () => void;
}) {
  const interactive = props.control.controlKind !== "status-only";
  const unavailable = props.disabled === true || props.control.availability.state !== "available";
  return (
    <Pressable
      accessibilityHint={props.description}
      accessibilityLabel={props.status ? `${props.label}, ${props.status}` : props.label}
      accessibilityRole={interactive ? "button" : "text"}
      accessibilityState={interactive ? { disabled: unavailable } : undefined}
      disabled={!interactive || unavailable}
      onPress={props.onPress}
    >
      <ListRowLayout
        icon={SECTION_ICONS[props.control.descriptor.section]}
        label={props.label}
        description={props.description}
        detail={props.status}
        detailPlacement={(props.status?.length ?? 0) > 16 ? "below" : "auto"}
        disabled={unavailable}
        accessory={
          interactive ? (
            <SymbolView
              name="chevron.right"
              size={15}
              tintColorClassName="accent-icon"
              type="monochrome"
              weight="semibold"
            />
          ) : undefined
        }
      />
    </Pressable>
  );
}

function preparedStatusText(
  input: MobilePreparedStatusInput,
  message: InterfaceTranslator["message"],
): string {
  const primary = message(mobileBetterT3PreparedStatusMessageKey(input));
  const detail = mobileBetterT3PreparedStatusDetail(input);
  if (detail === null) return primary;

  switch (detail.kind) {
    case "mcp-runtime":
      return `${primary} · ${message("settings.betterT3.status.mcpRuntime", {
        connected: detail.connectedCount,
        runtime: detail.runtimeCount,
        attention: detail.attentionCount,
        authRequired: detail.authRequiredCount,
      })}`;
    case "mcp-configured":
      return message("settings.betterT3.status.mcpConfiguredCount", {
        status: primary,
        count: detail.configuredCount,
      });
    case "skills-loaded":
      return `${primary} · ${message("settings.betterT3.status.skillsLoaded", {
        enabled: detail.enabledCount,
        total: detail.totalCount,
      })}`;
    case "skills-advertised":
      return `${primary} · ${message("settings.betterT3.status.skillsAdvertised", {
        enabled: detail.enabledCount,
        total: detail.totalCount,
      })}`;
    case "compatibility":
      return message("settings.betterT3.status.compatibilityCount", {
        status: primary,
        supported: detail.supportedCount,
        total: detail.totalCount,
      });
  }
}

function OnePasswordVaultSection(props: {
  readonly environmentId: EnvironmentId | null;
  readonly supported: boolean;
  readonly settings: OnePasswordVaultSettings | null;
  readonly updateSettings: (patch: OnePasswordVaultSettingsPatch) => Promise<boolean>;
  readonly onBrowse: (environmentId: EnvironmentId) => void;
}) {
  const translator = useMobileInterfaceTranslator();
  const translate = translator.message;
  const { environmentId } = props;
  const canManage = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const mayReload = useAtomValue(onePasswordVaultEnvironment.reload.permissionAtom(environmentId));
  const reload = useAtomCommand(onePasswordVaultEnvironment.reload, { reportFailure: false });
  const enabled = props.supported && props.settings?.enabled === true;
  const status = useEnvironmentQuery(
    environmentId !== null && enabled && canManage
      ? onePasswordVaultEnvironment.status({ environmentId, input: {} })
      : null,
  );
  const [accountDraft, setAccountDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [reloadPending, setReloadPending] = useState(false);
  const [reloadFailed, setReloadFailed] = useState(false);
  const savedAccount = props.settings?.account ?? "";
  const accountText = accountDraft ?? savedAccount;
  const account = parseOnePasswordAccountDraft(accountText);
  const disabled = environmentId === null || !props.supported || !canManage || saving;
  const statusView =
    status.data === null ? null : onePasswordVaultStatusView(status.data, translator);
  const note =
    environmentId === null
      ? translate("settings.betterT3.noEnvironment")
      : !props.supported
        ? translate("onePasswordVault.unavailable")
        : !canManage
          ? translate("onePasswordVault.readOnly")
          : null;

  const save = async (patch: OnePasswordVaultSettingsPatch) => {
    setSaving(true);
    const saved = await props.updateSettings(patch);
    setSaving(false);
    return saved;
  };
  const saveAccount = async () => {
    if (account === null || account === savedAccount) return;
    if (await save({ account })) setAccountDraft(null);
  };
  const load = async () => {
    if (environmentId === null) return;
    setReloadPending(true);
    setReloadFailed(false);
    const result = await reload({ environmentId, input: {} });
    setReloadPending(false);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) setReloadFailed(true);
  };

  return (
    <SettingsSection
      card
      title={translate("settings.betterT3.subgroup.one-password")}
      footer={translate("onePasswordVault.description")}
    >
      {note !== null ? <Text className="p-4 text-sm text-foreground-muted">{note}</Text> : null}
      {props.supported ? (
        <SettingsSwitchRow
          disabled={disabled}
          icon="lock"
          label={translate("onePasswordVault.enable.label")}
          subtitle={translate("onePasswordVault.enable.description")}
          value={enabled}
          onValueChange={(next) => void save({ enabled: next })}
        />
      ) : null}
      {props.supported ? (
        <View className="gap-2 p-4">
          <ConnectionFormField
            label={translate("onePasswordVault.account.label")}
            value={accountText}
            onChangeText={setAccountDraft}
            placeholder={translate("onePasswordVault.account.placeholder")}
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="off"
            maxLength={253}
            editable={!disabled}
          />
          <Text className="text-sm text-foreground-muted">
            {translate(
              account === null
                ? "onePasswordVault.account.invalid"
                : "onePasswordVault.account.description",
            )}
          </Text>
          <Button
            label={translate("onePasswordVault.account.save")}
            disabled={disabled || account === null || account === savedAccount}
            onPress={() => void saveAccount()}
          />
        </View>
      ) : null}
      {enabled && canManage ? (
        <View className="gap-3 p-4">
          {statusView === null ? (
            status.isPending ? (
              <AppActivityIndicator />
            ) : null
          ) : (
            <View className="gap-1">
              <Text className="text-base text-foreground">{statusView.title}</Text>
              {statusView.detail !== null ? (
                <Text className="text-sm text-foreground-muted">{statusView.detail}</Text>
              ) : null}
            </View>
          )}
          {reloadFailed ? (
            <Text accessibilityRole="alert" className="text-sm text-danger-foreground">
              {translate("onePasswordVault.reloadFailed")}
            </Text>
          ) : null}
          {statusView !== null && statusView.action !== null ? (
            <Button
              label={translate(
                statusView.action === "reload"
                  ? "onePasswordVault.reload"
                  : "onePasswordVault.load",
              )}
              icon="arrow.clockwise"
              loading={reloadPending || statusView.busy}
              disabled={!mayReload}
              onPress={() => void load()}
            />
          ) : null}
        </View>
      ) : null}
      {enabled ? (
        <SettingsSwitchRow
          disabled={disabled}
          icon="brain"
          label={translate("onePasswordVault.agentAccess.label")}
          subtitle={translate("onePasswordVault.agentAccess.description")}
          value={props.settings?.agentAccess === true}
          onValueChange={(agentAccess) => void save({ agentAccess })}
        />
      ) : null}
      {enabled && canManage && environmentId !== null ? (
        <Pressable
          accessibilityLabel={translate("onePasswordVault.browse")}
          accessibilityRole="button"
          onPress={() => props.onBrowse(environmentId)}
        >
          <ListRowLayout
            icon="magnifyingglass"
            label={translate("onePasswordVault.browse")}
            accessory={
              <SymbolView
                name="chevron.right"
                size={15}
                tintColorClassName="accent-icon"
                type="monochrome"
                weight="semibold"
              />
            }
          />
        </Pressable>
      ) : null}
    </SettingsSection>
  );
}

export function SettingsBetterT3RouteScreen() {
  return <BetterT3SettingsPage category={null} initialEnvironmentId={null} />;
}

export function SettingsBetterT3CategoryRouteScreen({
  route,
}: StaticScreenProps<{
  readonly category: BetterT3SettingsCategoryId;
  readonly environmentId?: EnvironmentId;
}>) {
  return (
    <BetterT3SettingsPage
      category={route.params.category}
      initialEnvironmentId={route.params.environmentId ?? null}
    />
  );
}

export function BetterT3SettingsSections(props: {
  readonly category: "general" | "appearance" | "chat" | "voice";
}) {
  return <BetterT3SettingsPage category={props.category} initialEnvironmentId={null} inline />;
}

function InlineSettingsPage({ children }: { readonly children: ReactNode }) {
  return <>{children}</>;
}

function BetterT3SettingsPage(props: {
  readonly category: BetterT3SettingsCategoryId | null;
  readonly initialEnvironmentId: EnvironmentId | null;
  readonly inline?: boolean;
}) {
  const navigation = useNavigation<BetterT3SettingsNavigation>();
  const { width } = useWindowDimensions();
  const gt = useGT();
  const translator = useMobileInterfaceTranslator();
  const { chatVisualMode } = useAppearancePreferences();
  const preferencesResult = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomSet(updateMobilePreferencesAtom);
  const updateServerSettings = useAtomCommand(serverEnvironment.updateSettings, {
    reportFailure: false,
  });
  const { environments: knownEnvironments } = useEnvironments();
  const { selectedTargets } = useSettingsEnvironmentFilter();
  const environments =
    props.initialEnvironmentId !== null || props.category === null
      ? knownEnvironments
      : selectedTargets;
  const projects = useProjects();
  const [requestedEnvironmentId, setSelectedEnvironmentId] = useState(props.initialEnvironmentId);
  const [selectedProjectId, setSelectedProjectId] = useState<ProjectId | null>(null);
  const [activeChoice, setActiveChoice] = useState<
    | "context-compaction"
    | "project-sort"
    | "reply-presentation"
    | "sidebar-style"
    | "thread-sort"
    | "reasoning"
    | null
  >(null);
  const [autoReasoningModelPickerOpen, setAutoReasoningModelPickerOpen] = useState(false);
  const [contextCompactionModelPickerOpen, setContextCompactionModelPickerOpen] = useState(false);

  const selectedEnvironmentId =
    requestedEnvironmentId ?? (environments.length === 1 ? environments[0]!.environmentId : null);

  const selectedEnvironment =
    environments.find((environment) => environment.environmentId === selectedEnvironmentId) ?? null;
  const selectedConfig = selectedEnvironment?.serverConfig ?? null;
  const providerSnapshots = useAtomValue(
    serverEnvironment.providersValueAtom(selectedEnvironmentId ?? EnvironmentId.make("unselected")),
  );
  const serverConfig =
    selectedConfig === null ? null : { ...selectedConfig, providers: providerSnapshots ?? [] };
  const environmentTargetId = resolveMobileBetterT3EnvironmentTarget({
    environmentId: selectedEnvironmentId,
    connectionPhase: selectedEnvironment?.connection.phase ?? "offline",
    serverConfigAvailable: serverConfig !== null,
  });
  const environmentAvailable = environmentTargetId !== null;
  const canWriteSettings = useEnvironmentScope(environmentTargetId, AuthSettingsWriteScope);
  const sharedScope =
    selectedEnvironment && environmentTargetId !== null
      ? { id: environmentTargetId, environment: selectedEnvironment.label }
      : null;
  const writable = (key: string) =>
    environmentAvailable &&
    canWriteSettings &&
    !isManagedSettingPath(serverConfig?.managedPolicy, key);
  const welcome = useEnvironmentQuery(
    props.category === "integrations" && environmentTargetId !== null
      ? serverEnvironment.welcome({ environmentId: environmentTargetId, input: {} })
      : null,
  );
  const loadedSkills = useEnvironmentQuery(
    props.category === "integrations" &&
      environmentTargetId !== null &&
      (serverConfig?.environment.capabilities.environmentSettingsVersion ?? 0) >= 1
      ? agentSettingsEnvironment.skills.listQuery({
          environmentId: environmentTargetId,
          input: { includeBody: false, forceReload: false },
        })
      : null,
  );
  const deviceAvailable = AsyncResult.isSuccess(preferencesResult) && !preferencesResult.waiting;
  const devicePreferences = AsyncResult.isSuccess(preferencesResult)
    ? preferencesResult.value
    : undefined;
  const deviceSettings = devicePreferences?.betterT3Device
    ? devicePreferences.betterT3Device
    : DEFAULT_CLEAN_BETTER_T3_SETTINGS_V1;
  const speed = devicePreferences?.presentationAnimationSpeed ?? 1;
  const replyPresentation = devicePreferences?.replyPresentation ?? DEFAULT_REPLY_PRESENTATION;
  const environmentSettings =
    serverConfig?.settings.betterT3Environment ?? DEFAULT_CLEAN_BETTER_T3_SETTINGS_V1;
  const mobileSurface = mobileBetterT3SurfaceForWidth(width);
  const categories = buildMobileBetterT3Categories({
    registry: BETTER_T3_FEATURE_REGISTRY,
    surface: mobileSurface,
    deviceAvailable,
    environmentAvailable,
    deviceSettings,
    environmentSettings,
    capabilities: serverConfig?.environment.capabilities ?? FALLBACK_CAPABILITIES,
  });

  const threadListLayout = resolveMobileThreadListLayout(
    devicePreferences?.legacyThreadListEnabled,
    devicePreferences?.boringThreadListEnabled,
  );
  const sidebarStyle = threadListLayout === "current" ? "standard" : threadListLayout;
  const reasoningMode = resolveMobileReasoningDisplayMode(devicePreferences?.betterT3Device);
  const previewModel = buildBetterT3SettingsPreviewModel({
    features: categories.flatMap((category) =>
      category.groups.flatMap((group) =>
        group.controls.map((control) => ({
          descriptor: control.descriptor,
          availability: control.availability,
          value: control.value,
          source: "better-t3" as const,
        })),
      ),
    ),
    chatVisualMode,
    contextWindowSelector:
      devicePreferences?.contextWindowMeterEnabled === false ? "native" : "better-t3",
    sidebarPosition: "left",
    classicSidebar: threadListLayout === "classic",
    boringSidebar: threadListLayout === "boring",
    showReasoning: reasoningMode !== "none",
    reasoningWorkingOverlay: reasoningMode === "working",
    reasoningInMessage: reasoningMode === "message",
  });
  const defaultProjectOrder =
    DEFAULT_SIDEBAR_PROJECT_SORT_ORDER === "manual"
      ? "updated_at"
      : DEFAULT_SIDEBAR_PROJECT_SORT_ORDER;
  const projectSortOrder = devicePreferences?.sidebarProjectSortOrder ?? defaultProjectOrder;
  const threadSortOrder =
    devicePreferences?.sidebarThreadSortOrder ?? DEFAULT_SIDEBAR_THREAD_SORT_ORDER;
  const autoReasoningModelSelection = serverConfig?.settings.autoReasoningModelSelection ?? null;
  const environmentProjects = useMemo(
    () => projects.filter((project) => project.environmentId === selectedEnvironmentId),
    [projects, selectedEnvironmentId],
  );
  const selectedProject = resolveMobileBetterT3ProjectSelection(
    projects,
    selectedEnvironmentId,
    selectedProjectId,
  );
  const gitWorkbenchFeatureEnabled = resolveBetterT3FeatureFlag(
    deviceSettings,
    "workspace.gitWorkbench",
  );
  const gitWorkbenchOwnerAvailability = resolveMobileGitWorkbenchAvailability({
    featureEnabled: deviceAvailable ? gitWorkbenchFeatureEnabled : null,
    gitWorkbenchVersion: serverConfig?.environment.capabilities.gitWorkbenchVersion,
    environmentId: environmentTargetId,
    threadId: null,
    cwd: selectedProject?.workspaceRoot ?? null,
  });
  const preparedStatusModel = prepareBetterT3StatusModel({
    surface: mobileSurface,
    connectionPhase: selectedEnvironment?.connection.phase ?? "connecting",
    capabilities: serverConfig?.environment.capabilities ?? null,
    lifecycleReceipt: mobileLifecycleReceiptFromWelcome(welcome.data),
    registry: BETTER_T3_FEATURE_REGISTRY,
    mcp:
      serverConfig === null
        ? null
        : {
            configuredCount:
              Object.keys(serverConfig.settings.mcpServers).length +
              serverConfig.settings.mcp.servers.length,
            runtimeServers: null,
          },
    skills:
      serverConfig === null
        ? null
        : {
            advertisedSkills: serverConfig.providers.flatMap((provider) => provider.skills),
            loadedSkills: loadedSkills.data?.skills ?? null,
          },
    project:
      selectedProject === null
        ? null
        : {
            projectId: selectedProject.id,
            checkpointsEnabled: selectedProject.checkpointsEnabled !== false,
          },
  });

  const updateEnvironmentSettings = async (patch: ServerSettingsPatch): Promise<boolean> => {
    if (
      environmentTargetId === null ||
      !readEnvironmentScope(environmentTargetId, AuthSettingsWriteScope) ||
      Object.keys(patch).some((key) => isManagedSettingPath(serverConfig?.managedPolicy, key))
    )
      return false;
    const result = await updateServerSettings({
      environmentId: environmentTargetId,
      input: { patch },
    });
    if (result._tag !== "Failure" || isAtomCommandInterrupted(result)) return true;
    const error = squashAtomCommandFailure(result);
    Alert.alert(
      translator.message("mobile.settings.betterT3.updateFailedTitle"),
      translator.message("mobile.settings.betterT3.updateFailedDescription", {
        message:
          error instanceof Error
            ? error.message
            : translator.message("settings.betterT3.availability.unavailable"),
      }),
    );
    return false;
  };

  const setSwitch = async (control: MobileBetterT3Control, enabled: boolean) => {
    const featureId = control.id as BetterT3SwitchFeatureId;
    if (control.descriptor.scope === "device") {
      savePreferences({
        transform: (current) =>
          createMobileBetterT3DevicePreferencePatch({
            settings: current.betterT3Device ?? DEFAULT_CLEAN_BETTER_T3_SETTINGS_V1,
            featureId,
            enabled,
          }),
      });
      return;
    }
    await updateEnvironmentSettings(
      createMobileBetterT3EnvironmentPatch({
        settings: environmentSettings,
        featureId,
        enabled,
      }),
    );
  };

  const navigateToControl = (featureId: BetterT3FeatureId) => {
    const destination = resolveMobileBetterT3Destination(featureId);
    switch (destination) {
      case null:
        return;
      case "GitOverview":
        if (environmentTargetId !== null && selectedProject !== null) {
          navigation.navigate("ProjectGitWorkbench", {
            environmentId: String(environmentTargetId),
            cwd: selectedProject.workspaceRoot,
            projectName: selectedProject.title,
          });
        }
        return;
      case "SettingsAgents":
        navigation.navigate("SettingsAgents");
        return;
      case "SettingsAppearance":
        navigation.navigate("SettingsAppearance");
        return;
      case "SettingsEnvironments":
        navigation.navigate("SettingsEnvironments");
        return;
      case "SettingsProjects":
        navigation.navigate("SettingsProjects");
        return;
      case "SettingsBetterT3ResourceDiagnostics":
        if (selectedEnvironmentId !== null) {
          navigation.navigate("SettingsBetterT3ResourceDiagnostics", {
            environmentId: selectedEnvironmentId,
          });
        }
        return;
      case "SettingsBetterT3TranscriptPortability":
        if (selectedEnvironmentId !== null) {
          navigation.navigate("SettingsBetterT3TranscriptPortability", {
            environmentId: selectedEnvironmentId,
          });
        }
    }
  };

  const setReasoningMode = (mode: ReasoningDisplayMode) =>
    savePreferences({
      transform: (current) => {
        const settings = current.betterT3Device ?? DEFAULT_CLEAN_BETTER_T3_SETTINGS_V1;
        return {
          betterT3Device: {
            ...settings,
            flags: { ...settings.flags, ...reasoningDisplayModeFlags(mode) },
          },
        };
      },
    });

  const resetControl = (control: MobileBetterT3Control) => {
    const label = translator.message(
      messageKey(control.descriptor.labelMessageId, "settings.betterT3.title"),
    );
    const disabled = control.availability.state !== "available";
    if (control.id === "chat.contextWindowSelector") {
      return devicePreferences?.contextWindowMeterEnabled === false ? (
        <SettingReset
          label={label}
          disabled={disabled}
          onReset={() =>
            savePreferences({
              contextWindowMeterEnabled: DEFAULT_CLIENT_SETTINGS.contextWindowMeterEnabled,
            })
          }
        />
      ) : null;
    }
    if (control.id === "chat.replyPresentation") {
      return replyPresentation !== DEFAULT_REPLY_PRESENTATION ? (
        <SettingReset
          label={label}
          disabled={disabled}
          onReset={() => savePreferences({ replyPresentation: DEFAULT_REPLY_PRESENTATION })}
        />
      ) : null;
    }
    if (control.id === "agent.reasoningVisibility") {
      const initial = resolveMobileReasoningDisplayMode(undefined);
      return reasoningMode !== initial ? (
        <SettingReset label={label} disabled={disabled} onReset={() => setReasoningMode(initial)} />
      ) : null;
    }
    if (control.id === "chat.classicSidebar") {
      return sidebarStyle !== "standard" ? (
        <SettingReset
          label={label}
          disabled={disabled}
          onReset={() =>
            savePreferences({
              transform: (current) => ({
                ...createMobileBetterT3DevicePreferencePatch({
                  settings: current.betterT3Device ?? DEFAULT_CLEAN_BETTER_T3_SETTINGS_V1,
                  featureId: "chat.classicSidebar",
                  enabled: false,
                }),
                boringThreadListEnabled: false,
              }),
            })
          }
        />
      ) : null;
    }
    if (
      control.id === "agent.contextCompactionModel" ||
      control.id === "agent.autoReasoningModel"
    ) {
      const key =
        control.id === "agent.contextCompactionModel"
          ? "contextCompactionModelSelection"
          : "autoReasoningModelSelection";
      return sharedScope && serverConfig?.settings[key] != null ? (
        <SettingReset
          label={label}
          scope={sharedScope}
          disabled={disabled || !writable(key)}
          onReset={() => void updateEnvironmentSettings({ [key]: DEFAULT_SERVER_SETTINGS[key] })}
        />
      ) : null;
    }
    const initial = mobileBetterT3ResetValue(control, deviceSettings, environmentSettings);
    if (initial === null) return null;
    if (control.descriptor.scope === "device") {
      return (
        <SettingReset
          label={label}
          disabled={disabled}
          onReset={() => void setSwitch(control, initial)}
        />
      );
    }
    return sharedScope ? (
      <SettingReset
        label={label}
        disabled={disabled || !writable("betterT3Environment")}
        scope={sharedScope}
        onReset={() => void setSwitch(control, initial)}
      />
    ) : null;
  };

  const renderControl = (control: MobileBetterT3Control) => {
    const label = translator.message(
      messageKey(control.descriptor.labelMessageId, "settings.betterT3.title"),
    );
    const description = translator.message(
      messageKey(control.descriptor.descriptionMessageId, "settings.betterT3.description"),
    );
    const status = translator.message(
      messageKey(
        control.availability.reasonMessageId ??
          `settings.betterT3.availability.${control.availability.state}`,
        "settings.betterT3.availability.unavailable",
      ),
    );
    const preparedStatus = mobileBetterT3PreparedStatusInput(preparedStatusModel, control.id);
    const preparedStatusLabel =
      preparedStatus === null ? null : preparedStatusText(preparedStatus, translator.message);
    const available =
      control.availability.state === "available" &&
      (control.descriptor.scope === "device" ||
        control.descriptor.controlKind !== "switch" ||
        writable("betterT3Environment"));
    if (control.id === "integration.mcp" || control.id === "integration.skills") {
      return (
        <ToolsBoardEntry
          key={control.id + ":" + environmentTargetId}
          environmentId={environmentTargetId}
          initialTab={control.id === "integration.skills" ? "skills" : "mcp"}
          status={available ? preparedStatusLabel : status}
        />
      );
    }
    if (control.id === "chat.contextWindowSelector") {
      return (
        <ContextWindowMeterSettingsPreview
          key={control.id}
          disabled={!available}
          enabled={devicePreferences?.contextWindowMeterEnabled ?? true}
          onValueChange={(enabled) =>
            savePreferences(
              createMobileBetterT3DeviceControlPatch({
                id: "chat.contextWindowSelector",
                value: enabled ? "better-t3" : "native",
              }),
            )
          }
        />
      );
    }
    if (control.id === "agent.contextCompaction") {
      return (
        <BetterT3ActionRow
          key={control.id}
          control={control}
          description={description}
          label={label}
          disabled={!writable("betterT3Environment")}
          onPress={() => setActiveChoice("context-compaction")}
          status={
            available
              ? translator.message(
                  control.value === true
                    ? "settings.betterT3.preview.examples.context.background"
                    : "settings.betterT3.preview.examples.context.native",
                )
              : status
          }
        />
      );
    }
    if (control.id === "chat.replyPresentation") {
      return (
        <BetterT3ActionRow
          key={control.id}
          control={control}
          description={description}
          label={label}
          onPress={() => setActiveChoice("reply-presentation")}
          status={
            available
              ? translator.message(`settings.betterT3.replyPresentation.${replyPresentation}`)
              : status
          }
        />
      );
    }
    if (control.id === "agent.reasoningVisibility") {
      return (
        <BetterT3ActionRow
          key={control.id}
          control={control}
          description={description}
          label={label}
          onPress={() => setActiveChoice("reasoning")}
          status={
            available
              ? translator.message(
                  `settings.betterT3.reasoning.${resolveMobileReasoningDisplayMode(devicePreferences?.betterT3Device)}`,
                )
              : status
          }
        />
      );
    }
    if (control.controlKind === "switch") {
      if (control.id === "workspace.gitWorkbench") {
        const ownerAvailable = mobileGitWorkbenchCanActivate(gitWorkbenchOwnerAvailability);
        const ownerStatusKey = mobileGitWorkbenchStatusMessageKey(gitWorkbenchOwnerAvailability);
        const ownerControl: MobileBetterT3Control = {
          ...control,
          controlKind: "link",
          availability: ownerAvailable
            ? { state: "available" }
            : {
                state:
                  gitWorkbenchOwnerAvailability.state === "unsupported"
                    ? "unsupported"
                    : "unavailable",
                reasonMessageId: ownerStatusKey,
              },
        };
        return (
          <View key={control.id}>
            <SettingsSwitchRow
              disabled={!available}
              icon={SECTION_ICONS[control.descriptor.section]}
              label={label}
              onValueChange={(enabled) => void setSwitch(control, enabled)}
              subtitle={available ? description : `${description} · ${status}`}
              value={control.value === true}
            />
            {control.value === true ? (
              <BetterT3ActionRow
                control={ownerControl}
                description={translator.message("mobile.git.moreDetail")}
                label={translator.message("mobile.thread.openGit")}
                onPress={() => navigateToControl(control.id)}
                status={translator.message(ownerStatusKey)}
              />
            ) : null}
          </View>
        );
      }
      return (
        <SettingsSwitchRow
          key={control.id}
          disabled={!available}
          icon={SECTION_ICONS[control.descriptor.section]}
          label={label}
          onValueChange={(enabled) => void setSwitch(control, enabled)}
          subtitle={
            control.availability.state === "available" ? description : `${description} · ${status}`
          }
          value={control.value === true}
        />
      );
    }
    if (control.id === "agent.contextCompactionModel") {
      const selection = serverConfig?.settings.contextCompactionModelSelection ?? null;
      return (
        <BetterT3ActionRow
          key={control.id}
          control={control}
          description={description}
          label={label}
          disabled={!writable("contextCompactionModelSelection")}
          onPress={() => setContextCompactionModelPickerOpen(true)}
          status={
            !available || serverConfig === null
              ? status
              : selection === null
                ? translator.message("settings.betterT3.value.automatic")
                : modelSelectionLabel(serverConfig, selection)
          }
        />
      );
    }
    if (control.id === "agent.autoReasoningModel") {
      return (
        <BetterT3ActionRow
          key={control.id}
          control={control}
          description={description}
          label={label}
          disabled={!writable("autoReasoningModelSelection")}
          onPress={() => setAutoReasoningModelPickerOpen(true)}
          status={
            !available || serverConfig === null
              ? status
              : autoReasoningModelSelection === null
                ? translator.message("settings.betterT3.value.automatic")
                : modelSelectionLabel(serverConfig, autoReasoningModelSelection)
          }
        />
      );
    }
    if (control.id === "chat.sorting") {
      return (
        <View key={control.id}>
          <BetterT3ActionRow
            control={control}
            label={translator.message("settings.betterT3.value.projectSort")}
            onPress={() => setActiveChoice("project-sort")}
            status={translator.message(
              projectSortOrder === "updated_at"
                ? "settings.betterT3.value.updated"
                : projectSortOrder === "manual"
                  ? "settings.betterT3.value.manual"
                  : "settings.betterT3.value.created",
            )}
          />
          {projectSortOrder !== defaultProjectOrder ? (
            <SettingReset
              label={translator.message("settings.betterT3.value.projectSort")}
              disabled={!available}
              onReset={() => savePreferences({ sidebarProjectSortOrder: defaultProjectOrder })}
            />
          ) : null}

          <BetterT3ActionRow
            control={control}
            label={translator.message("settings.betterT3.value.threadSort")}
            onPress={() => setActiveChoice("thread-sort")}
            status={translator.message(
              threadSortOrder === "updated_at"
                ? "settings.betterT3.value.updated"
                : "settings.betterT3.value.created",
            )}
          />
          {threadSortOrder !== DEFAULT_SIDEBAR_THREAD_SORT_ORDER ? (
            <SettingReset
              label={translator.message("settings.betterT3.value.threadSort")}
              disabled={!available}
              onReset={() =>
                savePreferences({ sidebarThreadSortOrder: DEFAULT_SIDEBAR_THREAD_SORT_ORDER })
              }
            />
          ) : null}
        </View>
      );
    }
    if (control.id === "chat.settling") {
      return <AutoSettleSettingsRows key={control.id} />;
    }
    if (control.id === "chat.classicSidebar") {
      return (
        <BetterT3ActionRow
          key={control.id}
          control={control}
          description={translator.message("settings.betterT3.sidebarStyle.description")}
          label={translator.message("settings.betterT3.sidebarStyle.title")}
          onPress={() => setActiveChoice("sidebar-style")}
          status={translator.message(`settings.betterT3.sidebarStyle.${sidebarStyle}`)}
        />
      );
    }
    return (
      <BetterT3ActionRow
        key={control.id}
        control={control}
        description={description}
        label={label}
        onPress={() => navigateToControl(control.id)}
        status={preparedStatusLabel ?? (available ? undefined : status)}
      />
    );
  };

  const resolve = useMessages();
  const pageTitle =
    props.category === null
      ? translator.message("settings.betterT3.title")
      : mobileCategoryLabel(props.category, translator.message, resolve);
  // Usage and Integrations (1Password) have hand-written rows the registry does not list.
  const openCategories = BETTER_T3_SETTINGS_CATEGORY_IDS.filter(
    (id) =>
      id === "usage" || id === "integrations" || categories.some((category) => category.id === id),
  );
  const pageGroups = categories.find((category) => category.id === props.category)?.groups ?? [];
  const needsEnvironment =
    props.category === "usage" ||
    props.category === "workspace" ||
    props.category === "integrations" ||
    pageGroups.some((group) =>
      group.controls.some((control) => control.descriptor.scope !== "device"),
    );

  const Page = props.inline ? InlineSettingsPage : AndroidScreenScaffold;
  const Content = props.inline ? Fragment : ScreenScaffoldScrollView;
  return (
    <Page title={pageTitle}>
      {props.inline ? null : <NativeStackScreenOptions options={{ title: pageTitle }} />}
      <Content>
        {!props.inline && props.category !== "appearance" ? (
          <Text className="px-2 text-sm leading-normal text-foreground-muted">
            {props.category === null
              ? translator.message("settings.betterT3.description")
              : translator.message(`settings.betterT3.category.${props.category}.description`)}
          </Text>
        ) : null}

        {props.category === null ||
        (needsEnvironment &&
          props.initialEnvironmentId === null &&
          (environments.length > 1 || selectedEnvironment === null)) ? (
          <SettingsSection card title={translator.message("settings.betterT3.environmentScope")}>
            {environments.length === 0 ? (
              <Text className="p-4 text-sm text-foreground-muted">
                {translator.message("settings.betterT3.noEnvironment")}
              </Text>
            ) : (
              <ScrollView
                horizontal
                contentContainerClassName="gap-2 p-3"
                showsHorizontalScrollIndicator={false}
              >
                {environments.map((environment) => {
                  const selected = environment.environmentId === selectedEnvironmentId;
                  return (
                    <Pressable
                      key={environment.environmentId}
                      accessibilityRole="radio"
                      accessibilityState={{ checked: selected }}
                      className={
                        selected
                          ? "min-h-12 justify-center rounded-full bg-primary px-4 py-2.5"
                          : "min-h-12 justify-center rounded-full border border-border bg-subtle px-4 py-2.5"
                      }
                      onPress={() => {
                        setSelectedProjectId(null);
                        setSelectedEnvironmentId(environment.environmentId);
                      }}
                    >
                      <Text
                        className={
                          selected
                            ? "font-t3-semibold text-primary-foreground"
                            : "font-t3-semibold text-foreground"
                        }
                      >
                        {environment.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>
            )}
          </SettingsSection>
        ) : null}
        {props.category === null ? (
          <SettingsSection card>
            {openCategories.map((id) => {
              const label = mobileCategoryLabel(id, translator.message, resolve);
              return (
                <Pressable
                  key={id}
                  accessibilityLabel={label}
                  accessibilityRole="button"
                  onPress={() =>
                    navigation.navigate("SettingsBetterT3Category", {
                      category: id,
                      ...(selectedEnvironmentId === null
                        ? {}
                        : { environmentId: selectedEnvironmentId }),
                    })
                  }
                >
                  <ListRowLayout
                    icon={BETTER_T3_CATEGORY_ICONS[id]}
                    label={label}
                    description={translator.message(`settings.betterT3.category.${id}.description`)}
                    accessory={
                      <SymbolView
                        name="chevron.right"
                        size={15}
                        tintColorClassName="accent-icon"
                        type="monochrome"
                        weight="semibold"
                      />
                    }
                  />
                </Pressable>
              );
            })}
          </SettingsSection>
        ) : null}

        {props.category === "usage" ? (
          <SettingsSection card title={translator.message("mobile.ui.usageLimitsAndPacing")}>
            <SettingsSwitchRow
              icon="clock"
              label={translator.message("mobile.ui.showUsagePace")}
              subtitle={translator.message("mobile.ui.dailyQuotaAllowanceAndPaceGuidanceSaved")}
              disabled={!deviceAvailable}
              value={devicePreferences?.usagePacingEnabled ?? true}
              onValueChange={(usagePacingEnabled) => savePreferences({ usagePacingEnabled })}
            />
            {devicePreferences?.usagePacingEnabled === false ? (
              <SettingReset
                label={translator.message("mobile.ui.showUsagePace")}
                disabled={!deviceAvailable}
                onReset={() =>
                  savePreferences({
                    usagePacingEnabled: DEFAULT_CLIENT_SETTINGS.usagePacingEnabled,
                  })
                }
              />
            ) : null}

            <SettingsSwitchRow
              icon="lock"
              label={translator.message("mobile.ui.hardDailyBudget")}
              subtitle={translator.message("mobile.ui.stopRequestsAtTheDailyAllowanceIncluding")}
              disabled={!writable("usageHardBudgetEnabled")}
              value={serverConfig?.settings.usageHardBudgetEnabled ?? false}
              onValueChange={(usageHardBudgetEnabled) => {
                void updateEnvironmentSettings({ usageHardBudgetEnabled });
              }}
            />
            {sharedScope &&
            serverConfig &&
            serverConfig.settings.usageHardBudgetEnabled !==
              DEFAULT_SERVER_SETTINGS.usageHardBudgetEnabled ? (
              <SettingReset
                label={translator.message("mobile.ui.hardDailyBudget")}
                scope={sharedScope}
                disabled={!writable("usageHardBudgetEnabled")}
                onReset={() =>
                  void updateEnvironmentSettings({
                    usageHardBudgetEnabled: DEFAULT_SERVER_SETTINGS.usageHardBudgetEnabled,
                  })
                }
              />
            ) : null}

            <SettingsSwitchRow
              icon="clock"
              label={gt`8-hour workday`}
              subtitle={translator.message("mobile.ui.startsWithFirstObservedUsageEachDay")}
              disabled={!deviceAvailable || devicePreferences?.usagePacingEnabled === false}
              value={(devicePreferences?.usagePacingWorkdayHours ?? 8) === 8}
              onValueChange={(enabled) =>
                savePreferences({ usagePacingWorkdayHours: enabled ? 8 : 24 })
              }
            />
            {devicePreferences?.usagePacingWorkdayHours === 24 ? (
              <SettingReset
                label={gt`8-hour workday`}
                disabled={!deviceAvailable}
                onReset={() =>
                  savePreferences({
                    usagePacingWorkdayHours: DEFAULT_CLIENT_SETTINGS.usagePacingWorkdayHours,
                  })
                }
              />
            ) : null}
          </SettingsSection>
        ) : null}

        {props.category === "usage" && serverConfig?.environment.platform.os === "darwin" ? (
          <SettingsSection
            card
            title={translator.message("settings.betterT3.subgroup.usage-accounts")}
          >
            <SettingsSwitchRow
              icon="lock"
              label={translator.message("mobile.agents.cursorKeychain")}
              disabled={
                !environmentAvailable ||
                !canWriteSettings ||
                isManagedSettingPath(serverConfig.managedPolicy, "cursorKeychainUsageEnabled")
              }
              value={serverConfig.settings.cursorKeychainUsageEnabled}
              onValueChange={(cursorKeychainUsageEnabled) => {
                void updateEnvironmentSettings({ cursorKeychainUsageEnabled });
              }}
            />
            {sharedScope &&
            serverConfig.settings.cursorKeychainUsageEnabled !==
              DEFAULT_SERVER_SETTINGS.cursorKeychainUsageEnabled ? (
              <SettingReset
                label={translator.message("mobile.agents.cursorKeychain")}
                scope={sharedScope}
                disabled={!writable("cursorKeychainUsageEnabled")}
                onReset={() =>
                  void updateEnvironmentSettings({
                    cursorKeychainUsageEnabled: DEFAULT_SERVER_SETTINGS.cursorKeychainUsageEnabled,
                  })
                }
              />
            ) : null}
          </SettingsSection>
        ) : null}

        {props.category === "workspace" ? (
          <>
            {selectedEnvironmentId !== null && environmentProjects.length > 0 ? (
              <SettingsSection
                card
                title={translator.message("settings.betterT3.status.projectRequired")}
              >
                <ScrollView
                  horizontal
                  contentContainerClassName="gap-2 p-3"
                  showsHorizontalScrollIndicator={false}
                >
                  <Pressable
                    accessibilityRole="radio"
                    accessibilityState={{ checked: selectedProjectId === null }}
                    className={
                      selectedProjectId === null
                        ? "rounded-full bg-primary px-4 py-2.5"
                        : "rounded-full border border-border bg-subtle px-4 py-2.5"
                    }
                    onPress={() => {
                      setSelectedProjectId(null);
                    }}
                  >
                    <Text
                      className={
                        selectedProjectId === null
                          ? "font-t3-semibold text-primary-foreground"
                          : "font-t3-semibold text-foreground"
                      }
                    >
                      {translator.message("settings.betterT3.status.projectRequired")}
                    </Text>
                  </Pressable>
                  {environmentProjects.map((project) => {
                    const selected = project.id === selectedProjectId;
                    return (
                      <Pressable
                        key={project.id}
                        accessibilityRole="radio"
                        accessibilityState={{ checked: selected }}
                        className={
                          selected
                            ? "rounded-full bg-primary px-4 py-2.5"
                            : "rounded-full border border-border bg-subtle px-4 py-2.5"
                        }
                        onPress={() => {
                          setSelectedProjectId(project.id);
                        }}
                      >
                        <Text
                          className={
                            selected
                              ? "font-t3-semibold text-primary-foreground"
                              : "font-t3-semibold text-foreground"
                          }
                        >
                          {project.title}
                        </Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>
              </SettingsSection>
            ) : null}
          </>
        ) : null}

        {pageGroups.map((group) => {
          const showTitle =
            group.controls.length > 1 ||
            group.controls.some((control) =>
              ["chat.sorting", "chat.settling", "workspace.gitWorkbench"].includes(control.id),
            ) ||
            group.definition.id === "animations" ||
            group.definition.id === "context-display";
          return (
            <SettingsSection
              card
              key={group.definition.id}
              {...(showTitle ? { title: translator.message(group.definition.titleMessageId) } : {})}
            >
              {group.definition.id === "response-metrics" ? (
                <SettingsSwitchRow
                  icon="chart.bar.xaxis"
                  label={translator.message("settings.responseMetrics.label")}
                  subtitle={translator.message("settings.responseMetrics.description")}
                  disabled={!deviceAvailable}
                  value={devicePreferences?.responseMetricsEnabled ?? false}
                  onValueChange={(responseMetricsEnabled) =>
                    savePreferences({ responseMetricsEnabled })
                  }
                />
              ) : null}
              {group.definition.id === "response-metrics" &&
              devicePreferences?.responseMetricsEnabled ? (
                <SettingReset
                  label={translator.message("settings.responseMetrics.label")}
                  disabled={!deviceAvailable}
                  onReset={() =>
                    savePreferences({
                      responseMetricsEnabled: DEFAULT_CLIENT_SETTINGS.responseMetricsEnabled,
                    })
                  }
                />
              ) : null}
              {group.controls.map((control) => (
                <Fragment key={control.id}>
                  {props.inline && control.id === "chat.presentationMotion" ? null : (
                    <>
                      {renderControl(control)}
                      {resetControl(control)}
                    </>
                  )}
                  {control.id === "chat.presentationMotion" ? (
                    <SliderRow
                      icon="timer"
                      label={gt`Speed`}
                      valueLabel={`${translator.number(speed, { maximumFractionDigits: 1 })}×`}
                      min={MIN_ANIMATION_SPEED}
                      max={MAX_ANIMATION_SPEED}
                      step={0.1}
                      value={speed}
                      disabled={
                        !deviceAvailable ||
                        control.availability.state !== "available" ||
                        control.value !== true
                      }
                      onChange={(value) =>
                        savePreferences({ presentationAnimationSpeed: Math.round(value * 10) / 10 })
                      }
                      minimumIcon="minus"
                      maximumIcon="plus"
                    />
                  ) : null}
                  {control.id === "chat.presentationMotion" && speed !== 1 ? (
                    <SettingReset
                      label={gt`Speed`}
                      disabled={!deviceAvailable}
                      onReset={() => savePreferences({ presentationAnimationSpeed: 1 })}
                    />
                  ) : null}
                  {props.inline && control.id === "chat.presentationMotion" ? null : (
                    <BetterT3FeaturePreview
                      speed={speed}
                      controls={[
                        {
                          id: control.id,
                          value:
                            control.id === "voice.outputLanguage"
                              ? (devicePreferences?.voiceInputOutputLanguage ?? "native")
                              : control.value,
                        },
                      ]}
                      model={previewModel}
                    />
                  )}
                </Fragment>
              ))}
              <BetterT3FeaturePreview
                group={group.definition.id}
                model={previewModel}
                controls={[]}
              />
            </SettingsSection>
          );
        })}

        {props.category === "sidebar" ? <HiddenProjectsSettings /> : null}

        {props.category === "integrations" ? (
          <OnePasswordVaultSection
            key={environmentTargetId ?? "none"}
            environmentId={environmentTargetId}
            supported={serverConfig?.onePasswordVault === true}
            settings={serverConfig?.settings.onePasswordVault ?? null}
            updateSettings={(patch) => updateEnvironmentSettings({ onePasswordVault: patch })}
            onBrowse={(environmentId) => navigation.navigate("SettingsVault", { environmentId })}
          />
        ) : null}
      </Content>
      <BetterT3ChoiceModal<typeof sidebarStyle>
        choices={(["standard", "classic", "boring"] as const).map((value) => ({
          value,
          label: translator.message(`settings.betterT3.sidebarStyle.${value}`),
        }))}
        current={sidebarStyle}
        onClose={() => setActiveChoice(null)}
        onSelect={(value) =>
          savePreferences({
            ...createMobileBetterT3DevicePreferencePatch({
              settings: deviceSettings,
              featureId: "chat.classicSidebar",
              enabled: value === "classic",
            }),
            boringThreadListEnabled: value === "boring",
          })
        }
        title={translator.message("settings.betterT3.sidebarStyle.title")}
        visible={activeChoice === "sidebar-style"}
      />
      <BetterT3ChoiceModal<ReplyPresentation>
        choices={ReplyPresentation.literals.map((value) => ({
          value,
          label: translator.message(`settings.betterT3.replyPresentation.${value}`),
        }))}
        current={replyPresentation}
        onClose={() => setActiveChoice(null)}
        onSelect={(replyPresentation) => savePreferences({ replyPresentation })}
        title={translator.message("betterT3.chat.replyPresentation.label")}
        visible={activeChoice === "reply-presentation"}
      />
      <BetterT3ChoiceModal<ReasoningDisplayMode>
        choices={REASONING_DISPLAY_MODES.map((value) => ({
          value,
          label: translator.message(`settings.betterT3.reasoning.${value}`),
        }))}
        current={resolveMobileReasoningDisplayMode(devicePreferences?.betterT3Device)}
        onClose={() => setActiveChoice(null)}
        onSelect={setReasoningMode}
        title={translator.message("betterT3.agent.reasoningVisibility.label")}
        visible={activeChoice === "reasoning"}
      />
      <BetterT3ChoiceModal<boolean>
        choices={[false, true].map((enabled) => ({
          value: enabled,
          label: translator.message(
            enabled
              ? "settings.betterT3.preview.examples.context.background"
              : "settings.betterT3.preview.examples.context.native",
          ),
          description: translator.message(
            enabled
              ? "settings.betterT3.compaction.betterT3Description"
              : "settings.betterT3.compaction.codexDescription",
          ),
        }))}
        current={resolveBetterT3FeatureFlag(environmentSettings, "agent.contextCompaction")}
        onClose={() => setActiveChoice(null)}
        onSelect={(enabled) =>
          void updateEnvironmentSettings(
            createMobileBetterT3EnvironmentPatch({
              settings: environmentSettings,
              featureId: "agent.contextCompaction",
              enabled,
            }),
          )
        }
        title={translator.message("betterT3.agent.contextCompaction.label")}
        visible={activeChoice === "context-compaction"}
      />
      <BetterT3ChoiceModal<SidebarProjectSortOrder>
        choices={(["updated_at", "created_at", "manual"] as const).map((value) => ({
          value,
          label: translator.message(
            value === "updated_at"
              ? "settings.betterT3.value.updated"
              : value === "manual"
                ? "settings.betterT3.value.manual"
                : "settings.betterT3.value.created",
          ),
        }))}
        current={projectSortOrder}
        onClose={() => setActiveChoice(null)}
        onSelect={(value) =>
          savePreferences(
            createMobileBetterT3DeviceControlPatch({
              id: "chat.sorting.projects",
              value,
            }),
          )
        }
        title={translator.message("settings.betterT3.value.projectSort")}
        visible={activeChoice === "project-sort"}
      />
      <BetterT3ChoiceModal<SidebarThreadSortOrder>
        choices={(["updated_at", "created_at"] as const).map((value) => ({
          value,
          label: translator.message(
            value === "updated_at"
              ? "settings.betterT3.value.updated"
              : "settings.betterT3.value.created",
          ),
        }))}
        current={threadSortOrder}
        onClose={() => setActiveChoice(null)}
        onSelect={(value) =>
          savePreferences(
            createMobileBetterT3DeviceControlPatch({
              id: "chat.sorting.threads",
              value,
            }),
          )
        }
        title={translator.message("settings.betterT3.value.threadSort")}
        visible={activeChoice === "thread-sort"}
      />
      {serverConfig === null ? null : (
        <>
          <ModelSelectionModal
            config={serverConfig}
            current={serverConfig.settings.contextCompactionModelSelection ?? null}
            defaultLabel={translator.message("settings.betterT3.value.automatic")}
            visible={contextCompactionModelPickerOpen}
            purpose="context-compaction"
            onClose={() => setContextCompactionModelPickerOpen(false)}
            onSelect={(selection: ModelSelection | null) =>
              void updateEnvironmentSettings(
                createMobileBetterT3EnvironmentControlPatch({
                  id: "agent.contextCompactionModel",
                  value: selection,
                }),
              )
            }
          />
          <ModelSelectionModal
            config={serverConfig}
            current={
              autoReasoningModelSelection === null
                ? null
                : stripAutoReasoning(autoReasoningModelSelection)
            }
            defaultLabel={translator.message("settings.betterT3.value.automatic")}
            purpose="decision"
            onClose={() => setAutoReasoningModelPickerOpen(false)}
            onSelect={(selection: ModelSelection | null) =>
              void updateEnvironmentSettings(
                createMobileBetterT3EnvironmentControlPatch({
                  id: "agent.autoReasoningModel",
                  value: selection,
                }),
              )
            }
            visible={autoReasoningModelPickerOpen}
          />
        </>
      )}
    </Page>
  );
}
