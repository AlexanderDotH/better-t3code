import type {
  BetterT3FeatureControlStateV1,
  BetterT3FeatureId,
  BetterT3SettingsInitialization,
  BetterT3SwitchFeatureId,
  EnvironmentId,
} from "@t3tools/contracts";
import {
  BETTER_T3_FEATURE_REGISTRY,
  CHAT_VISUAL_MODES,
  resolveBetterT3FeatureFlag,
  type SidebarPosition,
} from "@t3tools/contracts";
import {
  DEFAULT_CHAT_WIDTH_ADJUSTMENT_PERCENT,
  DEFAULT_CHAT_WIDTH_CUSTOMIZATION_ENABLED,
  DEFAULT_UNIFIED_SETTINGS,
  MAX_CHAT_WIDTH_ADJUSTMENT_PERCENT,
  MAX_GLASS_OPACITY,
  MIN_CHAT_WIDTH_ADJUSTMENT_PERCENT,
  MIN_GLASS_OPACITY,
} from "@t3tools/contracts/settings";
import {
  prepareBetterT3StatusModel,
  type BetterT3PreparedStatusModel,
  type BetterT3PreparedStatusState,
} from "@t3tools/client-runtime/better-t3-status";
import {
  isInterfaceMessageKey,
  type InterfaceMessageKey,
  type InterfaceTranslator,
} from "@t3tools/shared/interfaceLanguage";
import {
  BETTER_T3_SETTINGS_CATEGORY_IDS,
  BETTER_T3_SETTINGS_SUBGROUPS,
  getBetterT3SettingsSubgroupForFeature,
  getBetterT3SettingsSubgroups,
  type BetterT3SettingsCategoryId,
  type BetterT3SettingsSubgroupId,
} from "@t3tools/client-runtime/better-t3-settings-layout";
import { ToolsBoard } from "../tools-board/ToolsBoard";
import { Link, useLocation, useNavigate, useSearch } from "@tanstack/react-router";
import { agentSettingsEnvironment } from "../../state/agentSettings";
import { useState, type CSSProperties, type ReactNode } from "react";
import { ChatVisualModeSyncNotice } from "./ChatVisualModeSyncNotice";
import { isElectron } from "../../env";
import { useChatVisualMode, useSetChatVisualMode } from "../../chatVisualModeSync";
import {
  useEnvironmentProviders,
  useEnvironments,
  usePrimaryEnvironmentId,
  type EnvironmentPresentation,
} from "../../state/environments";
import {
  useClientSettings,
  updateClientSettings,
  useEnvironmentSettings,
  useUpdateEnvironmentSettings,
} from "../../hooks/useSettings";
import { useInterfaceTranslator } from "../../hooks/useInterfaceTranslator";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { Button } from "../ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import {
  SettingResetButton,
  SettingsPageContainer,
  SettingsRow,
  SettingsSearchTarget,
} from "./settingsLayout";
import {
  buildBetterT3ControlStates,
  buildBetterT3SwitchSettingsPatch,
  buildReasoningDisplaySettingsPatch,
  findBetterT3BlockingSwitch,
  resolveBetterT3DescriptorMessageKeys,
  resolveSelectedBetterT3EnvironmentId,
} from "./BetterT3SettingsPanel.logic";
import {
  BetterT3ReplyPresentationControl,
  useBetterT3PreparedControls,
} from "./BetterT3SettingsPanel.controls";
import { SidebarNavigationSettings } from "./SidebarNavigationSettings";
import { BetterT3SettingsSubgroup } from "./BetterT3SettingsSubgroup";
import {
  BETTER_T3_CHOICE_FEATURE_IDS,
  BetterT3FeatureChoice,
  type BetterT3ChoiceFeatureId,
  type BetterT3VisualChoiceValue,
} from "./BetterT3SettingsPreview";
import { buildBetterT3SettingsPreviewModel } from "./BetterT3SettingsPreview.logic";
import { SidebarSettingsPreview } from "./BetterT3SettingsExamples";
import { AgentSettingExample } from "./AgentSettingExample";
import { ReplyExample, SidebarClickExample, WorkingStatusExample } from "./ChatSettingExamples";
import { animationSettingExamples } from "./AnimationSettingExamples";
import { CardSwitchStyleExample } from "./CardSwitchStyleExample";
import { useProjectThreadPreviewCount } from "../../projectThreadPreviewSync";
import { InterfaceLanguageSettings } from "./InterfaceLanguageSettings";
import { ComposerLayoutSettings } from "./ComposerLayoutSettings";
import { CursorAccountUsageSettings } from "./CursorAccountUsageSettings";
import { HarnessChatSyncSettings } from "./HarnessChatSyncSettings";
import { HiddenProjectsSettings, HiddenThreadsSettings } from "./HiddenProjectsSettings";
import { TranscriptPortabilityControl } from "./TranscriptPortabilitySettings";
import { UsagePacingSettings } from "./UsagePacingSettings";
import { VoiceSettingsPanel } from "./VoiceSettingsPanel";
import { VoiceInputSettings } from "./VoiceInputSettings";
import { VoiceModeEnvironmentSettings, VoiceModePauseRow } from "./VoiceModeSettings";
import { searchableSetting } from "./settingsSearch";
import { ChatWidthPreview } from "./ChatWidthPreview";
import { ContextWindowMeterChoice } from "./ContextWindowMeterPreview";
import { OnePasswordVaultSettings } from "./OnePasswordVaultSettings";
type Translate = InterfaceTranslator["message"];
const BETTER_T3_SETTINGS_GROUPS = [
  ...new Set(BETTER_T3_SETTINGS_SUBGROUPS.map((group) => group.categoryId)),
].map((id) => ({ id, labelMessageId: `settings.betterT3.tab.${id}` as const }));
export interface BetterT3SettingsPanelViewProps {
  /** Shows one category as a page; every category renders when this is left out. */
  readonly activeCategory?: BetterT3SettingsCategoryId;
  /** Beside each category's title, for choosing the environment its settings apply to. */
  readonly environmentControl?: ReactNode;
  readonly features: ReadonlyArray<BetterT3FeatureControlStateV1>;
  readonly translate: Translate;
  readonly controls: Partial<Record<BetterT3FeatureId, ReactNode>>;
  readonly onSwitchChange: (featureId: BetterT3SwitchFeatureId, enabled: boolean) => void;
  readonly introduction?: ReactNode;
  readonly languageControl?: ReactNode;
  readonly usagePacingControl?: ReactNode;
  readonly chatWidthSettings?: ReactNode;
  readonly chatSettings?: ReactNode;
  readonly composerSettings?: ReactNode;
  readonly composerLayoutSettings?: ReactNode;
  readonly sidebarNavigationSettings?: ReactNode;
  readonly hiddenSidebarSettings?: ReactNode;
  readonly voiceSettings?: ReactNode;
  /** The selected environment's voice mode rows: live model, delegation and model ranking. */
  readonly voiceModeSettings?: ReactNode;
  readonly toolsBoard?: ReactNode;
  readonly onePasswordSettings?: ReactNode;
  readonly visualSettings?: ReactNode;
  readonly featureVisuals?: Partial<Record<BetterT3FeatureId, ReactNode>>;
  readonly featureChoices?: Partial<Record<BetterT3FeatureId, ReactNode>>;
}
const availabilityStatus = (
  feature: BetterT3FeatureControlStateV1,
  translate: Translate,
): string | null => {
  if (feature.availability.state === "available") return null;
  const fallbackMessageId: InterfaceMessageKey = `settings.betterT3.availability.${feature.availability.state}`;
  const reasonMessageId = feature.availability.reasonMessageId;
  return translate(
    reasonMessageId && isInterfaceMessageKey(reasonMessageId) ? reasonMessageId : fallbackMessageId,
  );
};
function featureStatus(props: {
  readonly feature: BetterT3FeatureControlStateV1;
  readonly features: ReadonlyArray<BetterT3FeatureControlStateV1>;
  readonly translate: Translate;
}): string | null {
  const parent = findBetterT3BlockingSwitch(props.feature, props.features);
  if (!parent) return availabilityStatus(props.feature, props.translate);
  const feature = props.translate(
    resolveBetterT3DescriptorMessageKeys(parent.descriptor).labelMessageId,
  );
  const parentCategory = getBetterT3SettingsSubgroupForFeature(parent.descriptor.id)?.categoryId;
  if (
    !parentCategory ||
    parentCategory ===
      getBetterT3SettingsSubgroupForFeature(props.feature.descriptor.id)?.categoryId
  ) {
    return props.translate("settings.betterT3.availability.requires", { feature });
  }
  return props.translate("settings.betterT3.availability.requiresOnPage", {
    feature,
    page: props.translate(`settings.betterT3.tab.${parentCategory}`),
  });
}
function FeatureControl({
  feature,
  control,
  translate,
  onSwitchChange,
}: {
  readonly feature: BetterT3FeatureControlStateV1;
  readonly control: ReactNode;
  readonly translate: BetterT3SettingsPanelViewProps["translate"];
  readonly onSwitchChange: BetterT3SettingsPanelViewProps["onSwitchChange"];
}) {
  if (feature.descriptor.controlKind !== "switch") return control;
  const featureId = feature.descriptor.id as BetterT3SwitchFeatureId;
  const messageIds = resolveBetterT3DescriptorMessageKeys(feature.descriptor);
  return (
    <Switch
      checked={feature.value === true}
      disabled={feature.availability.state !== "available"}
      aria-label={translate(messageIds.labelMessageId)}
      onCheckedChange={(checked) => onSwitchChange(featureId, Boolean(checked))}
    />
  );
}
function BetterT3ChatWidthSettings(props: {
  readonly chatWidthAdjustmentPercent: number;
  readonly chatWidthCustomizationEnabled: boolean;
  readonly translate: Translate;
  readonly onChatWidthAdjustmentPercentChange: (adjustmentPercent: number) => void;
  readonly onChatWidthCustomizationEnabledChange: (enabled: boolean) => void;
  readonly onChatWidthReset: () => void;
}) {
  const chatWidthAdjustmentRatio =
    (props.chatWidthAdjustmentPercent - MIN_CHAT_WIDTH_ADJUSTMENT_PERCENT) /
    (MAX_CHAT_WIDTH_ADJUSTMENT_PERCENT - MIN_CHAT_WIDTH_ADJUSTMENT_PERCENT);
  const chatWidthAdjustmentPosition = chatWidthAdjustmentRatio * 100;
  const chatContentWidthSliderStyle = {
    "--settings-slider-range-start": `${Math.min(50, chatWidthAdjustmentPosition)}%`,
    "--settings-slider-range-end": `${Math.max(50, chatWidthAdjustmentPosition)}%`,
  } as CSSProperties;
  const chatWidthIsCustomized =
    props.chatWidthCustomizationEnabled !== DEFAULT_CHAT_WIDTH_CUSTOMIZATION_ENABLED ||
    props.chatWidthAdjustmentPercent !== DEFAULT_CHAT_WIDTH_ADJUSTMENT_PERCENT;
  const formattedChatWidthAdjustment = `${props.chatWidthAdjustmentPercent > 0 ? "+" : props.chatWidthAdjustmentPercent < 0 ? "−" : ""}${Math.abs(props.chatWidthAdjustmentPercent)}%`;
  return (
    <>
      <SettingsRow
        {...searchableSetting("setting-chat-content-width")}
        title={props.translate("settings.betterT3.chatWidth.label")}
        description={props.translate("settings.betterT3.chatWidth.description")}
        resetAction={
          chatWidthIsCustomized ? (
            <SettingResetButton
              ariaLabel={props.translate("settings.common.resetAria", {
                label: props.translate("settings.betterT3.chatWidth.label"),
              })}
              onClick={props.onChatWidthReset}
            />
          ) : null
        }
        control={
          <Switch
            aria-controls="chat-width-adjustment-controls"
            aria-expanded={props.chatWidthCustomizationEnabled}
            aria-label={props.translate("settings.betterT3.chatWidth.label")}
            checked={props.chatWidthCustomizationEnabled}
            onCheckedChange={(checked) =>
              props.onChatWidthCustomizationEnabledChange(Boolean(checked))
            }
          />
        }
      >
        {props.chatWidthCustomizationEnabled ? (
          <div className="mt-3 border-t border-border/50 py-3" id="chat-width-adjustment-controls">
            <div className="flex items-center justify-between gap-3">
              <label
                className="text-xs font-medium text-muted-foreground"
                htmlFor="chat-width-adjustment"
              >
                {props.translate("settings.betterT3.chatWidth.adjustment")}
              </label>
              <output
                className="min-w-14 rounded-md bg-muted px-2 py-1 text-center font-mono text-xs font-medium tabular-nums text-foreground"
                htmlFor="chat-width-adjustment"
              >
                {formattedChatWidthAdjustment}
              </output>
            </div>
            <input
              aria-label={props.translate("settings.betterT3.chatWidth.adjustment")}
              className="settings-slider settings-slider-bipolar mt-2 w-full"
              id="chat-width-adjustment"
              max={MAX_CHAT_WIDTH_ADJUSTMENT_PERCENT}
              min={MIN_CHAT_WIDTH_ADJUSTMENT_PERCENT}
              onChange={(event) => {
                const adjustmentPercent = Number(event.currentTarget.value);
                if (
                  Number.isInteger(adjustmentPercent) &&
                  adjustmentPercent >= MIN_CHAT_WIDTH_ADJUSTMENT_PERCENT &&
                  adjustmentPercent <= MAX_CHAT_WIDTH_ADJUSTMENT_PERCENT
                ) {
                  props.onChatWidthAdjustmentPercentChange(adjustmentPercent);
                }
              }}
              step={10}
              style={chatContentWidthSliderStyle}
              type="range"
              value={props.chatWidthAdjustmentPercent}
            />
            <div
              aria-hidden="true"
              className="flex justify-between px-0.5 font-mono text-3xs tabular-nums text-muted-foreground/70"
            >
              <span>−100%</span>
              <span>0%</span>
              <span>+100%</span>
            </div>
            <ChatWidthPreview
              adjustmentPercent={props.chatWidthAdjustmentPercent}
              customizationEnabled={props.chatWidthCustomizationEnabled}
              translate={props.translate}
              valueLabel={formattedChatWidthAdjustment}
            />
          </div>
        ) : null}
      </SettingsRow>
    </>
  );
}
function BetterT3AppearanceSettings(props: {
  readonly glassOpacity: number;
  readonly macosWindowTransparency: boolean;
  readonly translate: Translate;
  readonly onGlassOpacityChange: (glassOpacity: number) => void;
  readonly onMacosWindowTransparencyChange: (enabled: boolean) => void;
}) {
  const glassOpacityRatio =
    (props.glassOpacity - MIN_GLASS_OPACITY) / (MAX_GLASS_OPACITY - MIN_GLASS_OPACITY);
  const glassOpacitySliderStyle = {
    "--settings-slider-progress": `${glassOpacityRatio * 100}%`,
    "--settings-slider-fill-offset": `${0.5 - glassOpacityRatio}rem`,
  } as CSSProperties;
  return (
    <>
      <SettingsRow
        {...searchableSetting("setting-glass-opacity")}
        description={props.translate("settings.appearance.glassDescription")}
        resetAction={
          props.glassOpacity !== DEFAULT_UNIFIED_SETTINGS.glassOpacity ? (
            <SettingResetButton
              ariaLabel={props.translate("settings.common.resetAria", {
                label: props.translate("settings.appearance.glassOpacity"),
              })}
              onClick={() => props.onGlassOpacityChange(DEFAULT_UNIFIED_SETTINGS.glassOpacity)}
            />
          ) : null
        }
        control={
          <div className="flex w-full items-center gap-3 sm:w-52">
            <output
              className="min-w-12 rounded-md bg-muted px-2 py-1 text-center font-mono text-xs font-medium tabular-nums text-foreground"
              htmlFor="glass-opacity"
            >
              {props.glassOpacity}%
            </output>
            <input
              aria-label={props.translate("settings.appearance.glassOpacity")}
              className="settings-slider min-w-0 flex-1"
              id="glass-opacity"
              max={MAX_GLASS_OPACITY}
              min={MIN_GLASS_OPACITY}
              onChange={(event) => {
                const glassOpacity = Number(event.currentTarget.value);
                if (
                  Number.isInteger(glassOpacity) &&
                  glassOpacity >= MIN_GLASS_OPACITY &&
                  glassOpacity <= MAX_GLASS_OPACITY
                ) {
                  props.onGlassOpacityChange(glassOpacity);
                }
              }}
              step={5}
              style={glassOpacitySliderStyle}
              type="range"
              value={props.glassOpacity}
            />
          </div>
        }
      />

      {isElectron && window.desktopBridge?.getClientPlatform?.() === "darwin" ? (
        <SettingsRow
          id="macos-window-transparency"
          title={props.translate("settings.application.title.macosTransparency")}
          description={props.translate("settings.appearance.macosTransparencyDescription")}
          control={
            <Switch
              checked={props.macosWindowTransparency}
              onCheckedChange={(checked) => props.onMacosWindowTransparencyChange(Boolean(checked))}
              aria-label={props.translate("settings.application.title.macosTransparency")}
            />
          }
        />
      ) : null}
    </>
  );
}
function ResponseMetricsSettings() {
  const enabled = useClientSettings((settings) => settings.responseMetricsEnabled);
  const updateSettings = updateClientSettings;
  const translate = useInterfaceTranslator().message;
  return (
    <SettingsRow
      {...searchableSetting("response-metrics")}
      title={translate("settings.responseMetrics.label")}
      description={translate("settings.responseMetrics.description")}
      control={
        <Switch
          checked={enabled}
          onCheckedChange={(checked) =>
            updateSettings({ responseMetricsEnabled: Boolean(checked) })
          }
          aria-label={translate("settings.responseMetrics.label")}
        />
      }
    />
  );
}
export function ContextWindowMeterSettings() {
  const enabled = useClientSettings((settings) => settings.contextWindowMeterEnabled);
  const updateSettings = updateClientSettings;
  const translator = useInterfaceTranslator();
  const translate = translator.message;
  return (
    <SettingsRow
      {...searchableSetting("legacy-context-window-indicator")}
      title={translate("settings.contextMeter.label")}
      description={translate("settings.contextMeter.description")}
      resetAction={
        enabled !== DEFAULT_UNIFIED_SETTINGS.contextWindowMeterEnabled ? (
          <SettingResetButton
            ariaLabel={translate("settings.common.resetAria", {
              label: translate("settings.contextMeter.label"),
            })}
            onClick={() =>
              updateSettings({
                contextWindowMeterEnabled: DEFAULT_UNIFIED_SETTINGS.contextWindowMeterEnabled,
              })
            }
          />
        ) : null
      }
    >
      <ContextWindowMeterChoice
        enabled={enabled}
        onChange={(contextWindowMeterEnabled) => updateSettings({ contextWindowMeterEnabled })}
        translator={translator}
      />
    </SettingsRow>
  );
}
function HiddenSidebarSettings() {
  return (
    <>
      <HiddenProjectsSettings />
      <HiddenThreadsSettings />
    </>
  );
}
function visibleBetterT3Features(props: BetterT3SettingsPanelViewProps) {
  return props.features.filter((feature) => {
    const id = feature.descriptor.id;
    if (id === "agent.reasoningWorkingOverlay" || id === "agent.reasoningInMessage") return false;
    return !(props.voiceSettings && id === "voice.credentials");
  });
}
function settingExample(feature: BetterT3FeatureControlStateV1, label: string) {
  if (feature.availability.state !== "available") return null;
  const enabled = feature.value === true;
  const id = feature.descriptor.id;
  switch (id) {
    case "agent.fetch":
    case "agent.parallelPlanImplementation":
    case "agent.projectCoordination":
      return <AgentSettingExample feature={id} enabled={enabled} label={label} />;
    case "chat.workingStatusInHeader":
      return <WorkingStatusExample header={enabled} label={label} />;
    case "chat.replyPresentation":
      return <ReplyExample label={label} />;
    case "chat.shiftClickShowLess":
      return <SidebarClickExample label={label} enabled={enabled} />;
    default:
      return null;
  }
}

function renderBetterT3FeatureRow(
  feature: BetterT3FeatureControlStateV1,
  props: Pick<
    BetterT3SettingsPanelViewProps,
    "features" | "translate" | "controls" | "onSwitchChange" | "featureChoices" | "featureVisuals"
  >,
) {
  const messageIds = resolveBetterT3DescriptorMessageKeys(feature.descriptor);
  const featureChoice = props.featureChoices?.[feature.descriptor.id];
  // Web offers three sidebar styles under this feature; mobile keeps its classic list switch.
  const isSidebarStyle =
    featureChoice !== undefined && feature.descriptor.id === "chat.classicSidebar";
  const label = props.translate(
    isSidebarStyle ? "settings.betterT3.sidebarStyle.title" : messageIds.labelMessageId,
  );
  return (
    <SettingsRow
      key={feature.descriptor.id}
      id={feature.descriptor.id}
      data-better-t3-feature={feature.descriptor.id}
      title={label}
      description={props.translate(
        isSidebarStyle
          ? "settings.betterT3.sidebarStyle.description"
          : messageIds.descriptionMessageId,
      )}
      status={featureStatus({ feature, features: props.features, translate: props.translate })}
      control={
        featureChoice ? null : (
          <FeatureControl
            feature={feature}
            control={props.controls[feature.descriptor.id] ?? null}
            translate={props.translate}
            onSwitchChange={props.onSwitchChange}
          />
        )
      }
    >
      {featureChoice ??
        props.featureVisuals?.[feature.descriptor.id] ??
        settingExample(feature, label)}
    </SettingsRow>
  );
}
function BetterT3SettingsContentBody(props: BetterT3SettingsPanelViewProps) {
  const visibleFeatures = visibleBetterT3Features(props);
  const additionalContent: Partial<Record<BetterT3SettingsSubgroupId, ReactNode>> = {
    language: props.languageControl ? (
      <SettingsSearchTarget id="better-t3-interface">{props.languageControl}</SettingsSearchTarget>
    ) : null,
    glass: props.visualSettings,
    "composer-input": props.composerLayoutSettings,
    "context-display": props.composerSettings,
    "sidebar-layout": props.sidebarNavigationSettings,
    "sidebar-hidden": props.hiddenSidebarSettings,
    "response-metrics": props.chatSettings,
    "chat-width": props.chatWidthSettings,
    "mcp-skills": props.toolsBoard,
    "one-password": props.onePasswordSettings,
  };
  const groups = BETTER_T3_SETTINGS_GROUPS.filter(
    (category) =>
      getBetterT3SettingsSubgroups(category.id).some(
        (subgroup) =>
          additionalContent[subgroup.id] ||
          visibleFeatures.some((feature) => subgroup.featureIds.includes(feature.descriptor.id)),
      ) ||
      (category.id === "usage" && props.usagePacingControl) ||
      (category.id === "voice" && props.voiceSettings),
  );
  const shownGroups = props.activeCategory
    ? groups.filter((group) => group.id === props.activeCategory)
    : groups;
  if (shownGroups.length === 0) {
    return (
      <p className="px-3 text-sm text-muted-foreground sm:px-4">
        {props.translate("settings.betterT3.noEnvironment")}
      </p>
    );
  }
  return (
    <div className="min-w-0 space-y-8">
      {shownGroups.map((group) => {
        const subgroups = getBetterT3SettingsSubgroups(group.id).flatMap((subgroup) => {
          const features = subgroup.featureIds.flatMap((id) =>
            visibleFeatures.filter((feature) => feature.descriptor.id === id),
          );
          const additional = additionalContent[subgroup.id];
          if (features.length === 0 && !additional) return [];
          return [
            <BetterT3SettingsSubgroup
              key={subgroup.id}
              groupId={subgroup.id}
              title={props.translate(subgroup.titleMessageId)}
              hideTitle={
                (features.length === 1 && !additional) ||
                subgroup.id === "language" ||
                subgroup.id === "response-metrics"
              }
            >
              {features.map((feature) => renderBetterT3FeatureRow(feature, props))}
              {additional}
            </BetterT3SettingsSubgroup>,
          ];
        });
        const specialized =
          group.id === "usage"
            ? props.usagePacingControl
            : group.id === "voice"
              ? props.voiceSettings
              : null;
        if (subgroups.length === 0 && !specialized) return null;
        return (
          <SettingsSearchTarget
            aria-labelledby={`better-t3-group-title-${group.id}`}
            className="space-y-6 outline-none"
            data-better-t3-group={group.id}
            id={`better-t3-group-${group.id}`}
            key={group.id}
            role="region"
          >
            <div
              className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3 px-3 sm:px-4"
              data-settings-scroll-target="start"
            >
              <div className="min-w-0 flex-1 basis-64">
                <h2
                  className="text-base font-semibold text-foreground"
                  id={`better-t3-group-title-${group.id}`}
                >
                  {props.translate(group.labelMessageId)}
                </h2>
                <p className="mt-0.5 max-w-2xl text-pretty text-xs leading-normal text-muted-foreground">
                  {props.translate(`settings.betterT3.category.${group.id}.description`)}
                </p>
              </div>
              {props.environmentControl}
            </div>
            {group.id === BETTER_T3_SETTINGS_CATEGORY_IDS[0] ? props.introduction : null}
            {subgroups}
            {specialized}
          </SettingsSearchTarget>
        );
      })}
    </div>
  );
}
export function BetterT3SettingsContent(props: BetterT3SettingsPanelViewProps) {
  return <BetterT3SettingsContentBody {...props} />;
}
function BetterT3SettingsPanelView(props: BetterT3SettingsPanelViewProps) {
  if (props.activeCategory === "voice") {
    const row = (id: BetterT3FeatureId) => {
      const feature = props.features.find((candidate) => candidate.descriptor.id === id);
      return feature ? renderBetterT3FeatureRow(feature, props) : null;
    };
    return (
      <VoiceSettingsPanel
        chatProvider={row("voice.chatProvider")}
        assemblyAiFallback={row("voice.assemblyAiFallback")}
        environmentControl={props.environmentControl}
        assemblyAiSettings={props.voiceSettings}
        transcriptTransfer={row("voice.transcriptPortability")}
        voiceMode={
          <>
            {row("voice.liveMode")}
            <VoiceModePauseRow />
            {props.voiceModeSettings ? (
              <>
                {props.environmentControl ? (
                  <div className="px-4 pt-3 empty:hidden sm:px-5">{props.environmentControl}</div>
                ) : null}
                {props.voiceModeSettings}
              </>
            ) : null}
          </>
        }
      />
    );
  }
  return (
    <SettingsPageContainer>
      <BetterT3SettingsContentBody {...props} />
    </SettingsPageContainer>
  );
}
type BetterT3Destination =
  | "/settings/better-t3"
  | "/settings/general"
  | "/settings/projects"
  | "/settings/appearance"
  | "/settings/integrations"
  | "/settings/source-control"
  | "/settings/import-chats"
  | "/settings/connections"
  | "/settings/diagnostics";
function resolveBetterT3ControlDestination(
  featureId: BetterT3FeatureId,
): BetterT3Destination | null {
  if (featureId === "workspace.checkpoints") return "/settings/projects";
  if (featureId === "voice.credentials") return "/settings/better-t3";
  if (featureId === "workspace.gitWorkbench") return "/settings/source-control";
  if (featureId === "integration.mcp" || featureId === "integration.skills") return null;
  if (featureId === "resource.diagnostics") return "/settings/diagnostics";
  if (featureId.startsWith("chat.")) return "/settings/appearance";
  if (featureId.startsWith("voice.")) return "/settings/general";
  if (featureId.startsWith("integration.")) return "/settings/integrations";
  if (featureId.startsWith("agent.")) return "/settings/general";
  return null;
}
function CapabilityControl(props: {
  readonly feature: BetterT3FeatureControlStateV1;
  readonly translate: Translate;
}) {
  const destination = resolveBetterT3ControlDestination(props.feature.descriptor.id);
  const disabled = props.feature.availability.state !== "available";
  if (props.feature.descriptor.controlKind === "status-only" || destination === null) {
    return (
      <span className="text-xs text-muted-foreground">
        {props.translate(`settings.betterT3.availability.${props.feature.availability.state}`)}
      </span>
    );
  }
  return (
    <Button render={<Link to={destination} />} size="xs" variant="outline" disabled={disabled}>
      {props.translate(
        props.feature.descriptor.controlKind === "link"
          ? "settings.betterT3.control.open"
          : "settings.betterT3.control.configure",
      )}
    </Button>
  );
}
type BetterT3PreparedStatusFeatureId =
  | "workspace.checkpoints"
  | "integration.remoteReadiness"
  | "integration.analyticsRemoval"
  | "integration.lifecycleHealth"
  | "integration.mcp"
  | "integration.skills"
  | "integration.compatibility";
function resolveBetterT3PreparedStatusMessageId(input: {
  readonly featureId: BetterT3PreparedStatusFeatureId;
  readonly state: BetterT3PreparedStatusState;
  readonly connectionPhase?: EnvironmentPresentation["connection"]["phase"];
}): InterfaceMessageKey {
  if (input.featureId === "integration.analyticsRemoval") {
    return "settings.betterT3.status.analyticsRemoved";
  }
  if (input.featureId === "integration.remoteReadiness" && input.state === "ready") {
    return "settings.betterT3.status.remoteReady";
  }
  if (input.featureId === "integration.remoteReadiness" && input.state === "degraded") {
    return "settings.betterT3.status.remoteLimited";
  }
  if (input.featureId === "integration.lifecycleHealth") {
    if (input.state === "ready") return "settings.betterT3.status.lifecycleHealthy";
    if (input.connectionPhase === "connecting" || input.connectionPhase === "reconnecting") {
      return "settings.betterT3.status.lifecycleReconnecting";
    }
    if (input.state === "unavailable" || input.state === "degraded") {
      return "settings.betterT3.status.lifecycleAttention";
    }
  }
  if (input.featureId === "integration.compatibility") {
    if (input.state === "ready") return "settings.betterT3.status.compatibilityCurrent";
    if (input.state === "degraded") return "settings.betterT3.status.compatibilityLimited";
  }
  if (input.state === "ready") return "settings.betterT3.status.supported";
  if (input.state === "disabled") return "settings.betterT3.control.statusDisabled";
  if (input.state === "unsupported") return "settings.betterT3.status.unsupported";
  if (input.state === "project-required") return "settings.betterT3.status.projectRequired";
  if (input.state === "unavailable") return "settings.betterT3.availability.unavailable";
  return "settings.betterT3.status.unknown";
}
function resolveBetterT3PreparedStatusText(input: {
  readonly featureId: BetterT3PreparedStatusFeatureId;
  readonly statuses: BetterT3PreparedStatusModel;
  readonly connectionPhase: EnvironmentPresentation["connection"]["phase"];
  readonly translate: Translate;
}): string {
  const status = input.statuses[input.featureId];
  const baseStatus = input.translate(
    resolveBetterT3PreparedStatusMessageId({
      featureId: input.featureId,
      state: status.state,
      connectionPhase: input.connectionPhase,
    }),
  );
  if (input.featureId === "integration.mcp") {
    const configuredCount = input.statuses["integration.mcp"].configuredCount;
    return configuredCount === null
      ? baseStatus
      : input.translate("settings.betterT3.status.mcpConfiguredCount", {
          status: baseStatus,
          count: configuredCount,
        });
  }
  if (input.featureId === "integration.skills") {
    const skills = input.statuses["integration.skills"];
    if (skills.advertisedCount === null) return baseStatus;
    if (skills.loadedCount === null) {
      return input.translate("settings.betterT3.status.skillsAdvertised", {
        enabled: skills.advertisedEnabledCount ?? 0,
        total: skills.advertisedCount,
      });
    }
    return input.translate("settings.betterT3.status.skillsSummary", {
      advertised: skills.advertisedCount,
      loaded: skills.loadedCount,
    });
  }
  if (input.featureId === "integration.compatibility") {
    const compatibility = input.statuses["integration.compatibility"];
    return input.translate("settings.betterT3.status.compatibilityCount", {
      status: baseStatus,
      supported: compatibility.supportedFeatureCount,
      total: compatibility.totalFeatureCount,
    });
  }
  return baseStatus;
}
function BetterT3PreparedStatusControl(props: {
  readonly status: string;
  readonly destination?: BetterT3Destination;
  readonly translate: Translate;
}) {
  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      <span className="text-xs text-muted-foreground">{props.status}</span>
      {props.destination ? (
        <Button render={<Link to={props.destination} />} size="xs" variant="outline">
          {props.translate("settings.betterT3.control.open")}
        </Button>
      ) : null}
    </div>
  );
}
function SidebarPositionControl(props: {
  readonly value: SidebarPosition;
  readonly disabled: boolean;
  readonly onChange: (value: SidebarPosition) => void;
  readonly translate: Translate;
}) {
  return (
    <Select
      value={props.value}
      disabled={props.disabled}
      onValueChange={(value) => {
        if (value === "left" || value === "right") props.onChange(value);
      }}
    >
      <SelectTrigger
        size="sm"
        className="w-32"
        aria-label={props.translate("settings.betterT3.sidebarPosition.label")}
      >
        <SelectValue>
          {props.translate(`settings.betterT3.sidebarPosition.${props.value}`)}
        </SelectValue>
      </SelectTrigger>
      <SelectPopup align="end">
        <SelectItem value="left">
          {props.translate("settings.betterT3.sidebarPosition.left")}
        </SelectItem>
        <SelectItem value="right">
          {props.translate("settings.betterT3.sidebarPosition.right")}
        </SelectItem>
      </SelectPopup>
    </Select>
  );
}
export interface BetterT3EnvironmentOption {
  readonly environmentId: EnvironmentId;
  readonly label: string;
}
function initializationMessageId(
  initialization: BetterT3SettingsInitialization,
): "settings.betterT3.initialization.clean" | "settings.betterT3.initialization.existing" {
  return initialization === "clean-install"
    ? "settings.betterT3.initialization.clean"
    : "settings.betterT3.initialization.existing";
}
function BetterT3EnvironmentControl(props: {
  readonly environmentOptions: ReadonlyArray<BetterT3EnvironmentOption>;
  readonly selectedEnvironmentId: EnvironmentId | null;
  readonly translate: Translate;
  readonly onEnvironmentChange: (environmentId: EnvironmentId) => void;
}) {
  // With one environment there is nothing to choose.
  if (props.environmentOptions.length < 2) return null;
  const selectedEnvironment = props.environmentOptions.find(
    (option) => option.environmentId === props.selectedEnvironmentId,
  );
  if (!selectedEnvironment) return null;
  return (
    <Select
      value={selectedEnvironment.environmentId}
      onValueChange={(value) => {
        const option = props.environmentOptions.find(
          (candidate) => candidate.environmentId === value,
        );
        if (option) props.onEnvironmentChange(option.environmentId);
      }}
    >
      <SelectTrigger
        size="sm"
        className="w-full max-w-60 sm:w-auto"
        aria-label={props.translate("settings.betterT3.selectEnvironment")}
      >
        <SelectValue>{selectedEnvironment.label}</SelectValue>
      </SelectTrigger>
      <SelectPopup align="end">
        {props.environmentOptions.map((option) => (
          <SelectItem key={option.environmentId} value={option.environmentId}>
            {option.label}
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}
function BetterT3SettingsIntroduction(props: {
  readonly deviceInitialization: BetterT3SettingsInitialization;
  readonly environmentInitialization: BetterT3SettingsInitialization | null;
  readonly translate: Translate;
}) {
  return (
    <div
      data-better-t3-introduction
      className="space-y-0.5 px-3 text-xs leading-normal text-muted-foreground sm:px-4"
    >
      <p className="max-w-2xl text-pretty">{props.translate("settings.betterT3.description")}</p>
      <p className="flex flex-wrap gap-x-4 text-muted-foreground/75">
        <span data-better-t3-scope="device">
          {props.translate("settings.betterT3.deviceScope")}:{" "}
          {props.translate(initializationMessageId(props.deviceInitialization))}
        </span>
        {props.environmentInitialization ? (
          <span data-better-t3-scope="environment">
            {props.translate("settings.betterT3.environmentScope")}:{" "}
            {props.translate(initializationMessageId(props.environmentInitialization))}
          </span>
        ) : null}
      </p>
    </div>
  );
}
function BetterT3ToolsBoard({ environmentId }: { environmentId: EnvironmentId }) {
  const tab = useSearch({ from: "/_chat/settings/better-t3", select: (search) => search.tab });
  const navigate = useNavigate();
  return (
    <SettingsSearchTarget id="better-t3-mcp-workspace" className="p-3 sm:p-4">
      <ToolsBoard
        key={environmentId}
        environmentId={environmentId}
        tab={tab ?? "mcp"}
        onTabChange={(next) =>
          void navigate({
            to: "/settings/better-t3",
            search: (previous) => ({
              ...previous,
              category: "integrations",
              tab: next === "skills" ? "skills" : undefined,
              environment: environmentId,
            }),
            hash: "",
            replace: true,
            resetScroll: false,
            hashScrollIntoView: false,
          })
        }
      />
    </SettingsSearchTarget>
  );
}

function SelectedEnvironmentBetterT3SettingsPanel(props: {
  readonly category: BetterT3SettingsCategoryId;
  readonly environment: EnvironmentPresentation;
  readonly environmentOptions: ReadonlyArray<BetterT3EnvironmentOption>;
  readonly deviceInitialization: BetterT3SettingsInitialization;
  readonly onEnvironmentChange: (environmentId: EnvironmentId) => void;
}) {
  const settings = useEnvironmentSettings(props.environment.environmentId);
  const serverProviders = useEnvironmentProviders().get(props.environment.environmentId) ?? [];
  const updateSettings = useUpdateEnvironmentSettings(props.environment.environmentId);
  const translator = useInterfaceTranslator();
  const translate = ((messageId, values) =>
    translator.message(messageId, values)) satisfies Translate;
  const environmentCapabilities = props.environment.serverConfig?.environment.capabilities;
  const capabilities = Object.fromEntries(
    Object.entries(environmentCapabilities ?? {}).filter(
      (entry): entry is [string, number | boolean] =>
        typeof entry[1] === "number" || typeof entry[1] === "boolean",
    ),
  );
  const environmentAvailable =
    props.environment.connection.phase === "connected" && props.environment.serverConfig !== null;
  const welcomeQuery = useEnvironmentQuery(
    environmentAvailable
      ? serverEnvironment.welcome({
          environmentId: props.environment.environmentId,
          input: {},
        })
      : null,
  );
  const loadedSkillsQuery = useEnvironmentQuery(
    environmentAvailable &&
      (props.environment.serverConfig?.environment.capabilities.environmentSettingsVersion ?? 0) >=
        1
      ? agentSettingsEnvironment.skills.listQuery({
          environmentId: props.environment.environmentId,
          input: { includeBody: false, forceReload: false },
        })
      : null,
  );
  const features = buildBetterT3ControlStates({
    registry: BETTER_T3_FEATURE_REGISTRY,
    device: settings.betterT3Device,
    environment: settings.betterT3Environment,
    surface: isElectron ? "desktop" : "web",
    capabilities,
    environmentAvailable,
  }).filter(
    ({ descriptor }) =>
      descriptor.id !== "agent.deepPlanReviewModel" ||
      environmentCapabilities?.deepPlanning?.version === 2,
  );
  const chatVisualMode = useChatVisualMode();
  const setChatVisualMode = useSetChatVisualMode();
  const { count: sidebarPreviewCount } = useProjectThreadPreviewCount();
  const previewModel = buildBetterT3SettingsPreviewModel({
    features,
    chatVisualMode,
    contextWindowSelector: settings.contextWindowSelector,
    sidebarPosition: settings.sidebarPosition,
    boringSidebar: settings.boringSidebarEnabled,
    showReasoning: settings.showReasoning,
    reasoningWorkingOverlay: resolveBetterT3FeatureFlag(
      settings.betterT3Device,
      "agent.reasoningWorkingOverlay",
    ),
    reasoningInMessage: resolveBetterT3FeatureFlag(
      settings.betterT3Device,
      "agent.reasoningInMessage",
    ),
    chatWidth: settings.chatWidth,
    chatWidthCustomizationEnabled: settings.chatWidthCustomizationEnabled,
    chatWidthAdjustmentPercent: settings.chatWidthAdjustmentPercent,
  });
  const onSwitchChange = (featureId: BetterT3SwitchFeatureId, enabled: boolean) => {
    const descriptor = BETTER_T3_FEATURE_REGISTRY.find((entry) => entry.id === featureId);
    if (!descriptor) return;
    updateSettings(buildBetterT3SwitchSettingsPatch(featureId, enabled, descriptor.scope));
  };
  const onVisualChoiceChange = (
    featureId: BetterT3ChoiceFeatureId,
    value: BetterT3VisualChoiceValue,
  ) => {
    if (featureId === "agent.reasoningVisibility") {
      if (value === "none" || value === "chat" || value === "working" || value === "message") {
        updateSettings(buildReasoningDisplaySettingsPatch(value));
      }
      return;
    }
    if (featureId === "chat.sidebarPosition") {
      if (value === "left" || value === "right") updateSettings({ sidebarPosition: value });
      return;
    }
    if (featureId === "chat.classicSidebar") {
      onSwitchChange(featureId, value === true);
      // The same setting as the Boring sidebar switch in Labs.
      updateSettings({ boringSidebarEnabled: value === "boring" });
      return;
    }
    if (featureId === "chat.presentation") {
      const mode = CHAT_VISUAL_MODES.find((mode) => mode === value);
      if (mode) setChatVisualMode(mode);
      return;
    }
    if (featureId === "chat.contextWindowSelector") {
      if (value === "native" || value === "better-t3") {
        updateSettings({ contextWindowSelector: value });
      }
      return;
    }
    if (featureId === "voice.outputLanguage") {
      if (value === "native" || value === "english")
        updateSettings({ voiceInputOutputLanguage: value });
      return;
    }
    if (typeof value === "boolean") onSwitchChange(featureId, value);
  };
  const featureChoices = (() => {
    const choices: Partial<Record<BetterT3FeatureId, ReactNode>> = {};
    for (const featureId of BETTER_T3_CHOICE_FEATURE_IDS) {
      const feature = features.find((entry) => entry.descriptor.id === featureId);
      if (!feature) continue;
      let value: BetterT3VisualChoiceValue;
      switch (featureId) {
        case "voice.outputLanguage":
          value = settings.voiceInputOutputLanguage;
          break;
        case "agent.reasoningVisibility":
          value = !previewModel.agent.reasoningVisibility
            ? "none"
            : previewModel.agent.reasoningWorkingOverlay
              ? "working"
              : previewModel.agent.reasoningInMessage
                ? "message"
                : "chat";
          break;
        case "chat.sidebarPosition":
          value = previewModel.chat.sidebarPosition;
          break;
        case "chat.classicSidebar":
          value = previewModel.chat.classicSidebar
            ? true
            : previewModel.chat.boringSidebar
              ? "boring"
              : false;
          break;
        case "chat.presentation":
          value = previewModel.chat.presentation;
          break;
        case "chat.contextWindowSelector":
          value = previewModel.chat.contextWindowSelector;
          break;
        case "chat.classicBubbleOnly":
          value = feature.availability.state === "available" && feature.value === true;
          break;
        default:
          value = feature.value === true;
      }
      choices[featureId] = (
        <div key={featureId}>
          <BetterT3FeatureChoice
            disabled={feature.availability.state !== "available"}
            featureId={featureId}
            key={featureId}
            model={previewModel}
            onChange={(nextValue) => onVisualChoiceChange(featureId, nextValue)}
            translate={translate}
            value={value}
          />
          {featureId === "chat.presentation" ? (
            <ChatVisualModeSyncNotice translate={translate} />
          ) : null}
        </div>
      );
    }
    return choices;
  })();
  const preparedControls = useBetterT3PreparedControls({
    environmentId: props.environment.environmentId,
    settings,
    providers: serverProviders,
    features,
    translate,
    updateSettings,
  });
  const preparedStatuses = prepareBetterT3StatusModel({
    surface: isElectron ? "desktop" : "web",
    connectionPhase: props.environment.connection.phase,
    capabilities: props.environment.serverConfig?.environment.capabilities ?? null,
    lifecycleReceipt: welcomeQuery.data === null ? null : "welcome",
    registry: BETTER_T3_FEATURE_REGISTRY,
    mcp: props.environment.serverConfig
      ? {
          configuredCount: Object.keys(settings.mcpServers).length + settings.mcp.servers.length,
          runtimeServers: null,
        }
      : null,
    skills: props.environment.serverConfig
      ? {
          advertisedSkills: serverProviders.flatMap((provider) => provider.skills),
          loadedSkills: loadedSkillsQuery.data?.skills ?? null,
        }
      : null,
    project: null,
  });
  const preparedStatusControls = (() => {
    const controls: Partial<Record<BetterT3FeatureId, ReactNode>> = {};
    const addStatus = (
      featureId: BetterT3PreparedStatusFeatureId,
      destination?: BetterT3Destination,
    ) => {
      controls[featureId] = (
        <BetterT3PreparedStatusControl
          key={featureId}
          {...(destination === undefined ? {} : { destination })}
          status={resolveBetterT3PreparedStatusText({
            featureId,
            statuses: preparedStatuses,
            connectionPhase: props.environment.connection.phase,
            translate,
          })}
          translate={translate}
        />
      );
    };
    addStatus("workspace.checkpoints", "/settings/projects");
    addStatus("integration.remoteReadiness");
    addStatus("integration.analyticsRemoval");
    addStatus("integration.lifecycleHealth");
    addStatus("integration.mcp");
    addStatus("integration.skills");
    addStatus("integration.compatibility");
    return controls;
  })();
  const controls = (() => {
    const entries: Array<readonly [BetterT3FeatureId, ReactNode]> = [];
    for (const feature of features) {
      if (feature.descriptor.controlKind === "switch") continue;
      const preparedStatusControl = preparedStatusControls[feature.descriptor.id];
      if (preparedStatusControl !== undefined) {
        entries.push([feature.descriptor.id, preparedStatusControl]);
        continue;
      }
      const preparedControl = preparedControls[feature.descriptor.id];
      if (preparedControl !== undefined) {
        entries.push([feature.descriptor.id, preparedControl]);
        continue;
      }
      // Its chat list sits under the row instead.
      if (feature.descriptor.id === "workspace.chatPortability") continue;
      if (feature.descriptor.id === "voice.transcriptPortability") {
        entries.push([
          feature.descriptor.id,
          feature.availability.state === "available" ? (
            <TranscriptPortabilityControl
              key={props.environment.environmentId}
              environmentId={props.environment.environmentId}
            />
          ) : null,
        ]);
        continue;
      }
      if (feature.descriptor.id === "chat.sidebarPosition") {
        entries.push([
          feature.descriptor.id,
          <SidebarPositionControl
            key={feature.descriptor.id}
            value={settings.sidebarPosition}
            disabled={feature.availability.state !== "available"}
            onChange={(sidebarPosition) => updateSettings({ sidebarPosition })}
            translate={translate}
          />,
        ]);
        continue;
      }
      entries.push([
        feature.descriptor.id,
        <CapabilityControl key={feature.descriptor.id} feature={feature} translate={translate} />,
      ]);
    }
    return Object.fromEntries(entries) as Partial<Record<BetterT3FeatureId, ReactNode>>;
  })();
  const featureRow = (id: BetterT3FeatureId) => {
    const feature = features.find((candidate) => candidate.descriptor.id === id);
    return feature
      ? renderBetterT3FeatureRow(feature, {
          features,
          translate,
          controls,
          featureChoices,
          onSwitchChange,
        })
      : null;
  };
  return (
    <BetterT3SettingsPanelView
      features={features}
      translate={translate}
      controls={controls}
      featureChoices={featureChoices}
      featureVisuals={{
        ...animationSettingExamples(features, translate),
        "chat.cardSwitchStyle": (
          <CardSwitchStyleExample
            disabled={
              features.find(({ descriptor }) => descriptor.id === "chat.cardSwitchStyle")
                ?.availability.state !== "available"
            }
            motionStyle={settings.cardSwitchStyle}
            translate={translate}
          />
        ),
        "chat.previewCount": (
          <SidebarSettingsPreview
            previewCount={sidebarPreviewCount}
            projectOrder={settings.sidebarProjectSortOrder}
            threadOrder={settings.sidebarThreadSortOrder}
            settleAfterDays={settings.sidebarAutoSettleAfterDays}
            settleOnMerge={settings.sidebarAutoSettleOnMerge}
            draftIndicators={previewModel.chat.draftIndicators}
            translate={translate}
          />
        ),
        "workspace.chatPortability": (
          <HarnessChatSyncSettings environmentId={props.environment.environmentId} />
        ),
      }}
      composerSettings={<ContextWindowMeterSettings />}
      composerLayoutSettings={<ComposerLayoutSettings />}
      sidebarNavigationSettings={<SidebarNavigationSettings betterT3 />}
      hiddenSidebarSettings={<HiddenSidebarSettings />}
      chatSettings={<ResponseMetricsSettings />}
      usagePacingControl={
        <>
          <UsagePacingSettings environmentId={props.environment.environmentId} />
          <CursorAccountUsageSettings
            key={props.environment.environmentId}
            environmentId={props.environment.environmentId}
          />
        </>
      }
      toolsBoard={
        props.category === "integrations" && environmentAvailable ? (
          <BetterT3ToolsBoard environmentId={props.environment.environmentId} />
        ) : null
      }
      onePasswordSettings={
        <OnePasswordVaultSettings
          key={props.environment.environmentId}
          environmentId={props.environment.environmentId}
        />
      }
      voiceModeSettings={
        <VoiceModeEnvironmentSettings
          key={props.environment.environmentId}
          environmentId={props.environment.environmentId}
          disabled={!environmentAvailable}
        />
      }
      voiceSettings={
        <VoiceInputSettings
          key={props.environment.environmentId}
          environmentId={props.environment.environmentId}
          disabled={!environmentAvailable}
          assemblyAiSettings={featureRow("voice.assemblyAi")}
          translationSettings={featureRow("voice.outputLanguage")}
        />
      }
      languageControl={
        <div id="better-t3-interface-language">
          <InterfaceLanguageSettings />
        </div>
      }
      chatWidthSettings={
        <BetterT3ChatWidthSettings
          chatWidthAdjustmentPercent={settings.chatWidthAdjustmentPercent}
          chatWidthCustomizationEnabled={settings.chatWidthCustomizationEnabled}
          translate={translate}
          onChatWidthAdjustmentPercentChange={(chatWidthAdjustmentPercent) =>
            updateSettings({ chatWidthAdjustmentPercent })
          }
          onChatWidthCustomizationEnabledChange={(chatWidthCustomizationEnabled) =>
            updateSettings({ chatWidthCustomizationEnabled })
          }
          onChatWidthReset={() =>
            updateSettings({
              chatWidthCustomizationEnabled: DEFAULT_CHAT_WIDTH_CUSTOMIZATION_ENABLED,
              chatWidthAdjustmentPercent: DEFAULT_CHAT_WIDTH_ADJUSTMENT_PERCENT,
            })
          }
        />
      }
      visualSettings={
        <BetterT3AppearanceSettings
          glassOpacity={settings.glassOpacity}
          macosWindowTransparency={settings.macosWindowTransparency}
          translate={translate}
          onGlassOpacityChange={(glassOpacity) => updateSettings({ glassOpacity })}
          onMacosWindowTransparencyChange={(macosWindowTransparency) =>
            updateSettings({ macosWindowTransparency })
          }
        />
      }
      onSwitchChange={onSwitchChange}
      activeCategory={props.category}
      environmentControl={
        <BetterT3EnvironmentControl
          environmentOptions={props.environmentOptions}
          selectedEnvironmentId={props.environment.environmentId}
          translate={translate}
          onEnvironmentChange={props.onEnvironmentChange}
        />
      }
      introduction={
        <BetterT3SettingsIntroduction
          deviceInitialization={props.deviceInitialization}
          environmentInitialization={settings.betterT3Environment.initialization}
          translate={translate}
        />
      }
    />
  );
}
const CURSOR_USAGE_TARGET = "cursor-keychain-usage";
function findCursorUsageEnvironmentId(
  environments: ReadonlyArray<EnvironmentPresentation>,
  preferredEnvironmentId: EnvironmentId | null,
): EnvironmentId | undefined {
  const macs = environments.filter(
    (environment) =>
      environment.connection.phase === "connected" &&
      environment.serverConfig?.environment.platform?.os === "darwin",
  );
  return (macs.find((mac) => mac.environmentId === preferredEnvironmentId) ?? macs[0])
    ?.environmentId;
}
export function BetterT3SettingsPanel({
  category,
  initialEnvironmentId,
}: {
  readonly category: BetterT3SettingsCategoryId;
  readonly initialEnvironmentId?: EnvironmentId;
}) {
  const { environments } = useEnvironments();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const deviceSettings = useClientSettings((settings) => settings.betterT3Device);
  const hash = useLocation({ select: (location) => location.hash });
  const [choice, setChoice] = useState<{
    readonly environmentId: EnvironmentId;
    readonly hash: string;
  } | null>(null);
  const preferredEnvironmentId = resolveSelectedBetterT3EnvironmentId(
    environments,
    choice?.environmentId ?? initialEnvironmentId ?? null,
    primaryEnvironmentId,
  );
  // Only a Mac has the Cursor row, so a link to it opens on one until another is chosen there.
  const selectedEnvironmentId =
    hash === CURSOR_USAGE_TARGET && choice?.hash !== hash
      ? (findCursorUsageEnvironmentId(environments, preferredEnvironmentId) ??
        preferredEnvironmentId)
      : preferredEnvironmentId;
  const selectedEnvironment =
    environments.find((environment) => environment.environmentId === selectedEnvironmentId) ?? null;
  const environmentOptions = environments.map((environment) => ({
    environmentId: environment.environmentId,
    label: environment.label,
  }));
  const translator = useInterfaceTranslator();
  if (!selectedEnvironment) {
    const features = buildBetterT3ControlStates({
      registry: BETTER_T3_FEATURE_REGISTRY.filter(
        ({ id }) =>
          id === "chat.replyPresentation" ||
          id === "voice.chatProvider" ||
          id === "voice.assemblyAiFallback",
      ),
      device: deviceSettings,
      environment: DEFAULT_UNIFIED_SETTINGS.betterT3Environment,
      surface: isElectron ? "desktop" : "web",
      capabilities: {},
      environmentAvailable: false,
    });
    return (
      <BetterT3SettingsPanelView
        activeCategory={category}
        features={features}
        controls={{
          "chat.replyPresentation": (
            <BetterT3ReplyPresentationControl translate={translator.message} />
          ),
        }}
        onSwitchChange={(id, enabled) => {
          if (id === "voice.chatProvider" || id === "voice.assemblyAiFallback") {
            void updateClientSettings({ betterT3Device: { version: 1, flags: { [id]: enabled } } });
          }
        }}
        translate={translator.message}
        chatSettings={<ResponseMetricsSettings />}
        composerSettings={<ContextWindowMeterSettings />}
        composerLayoutSettings={<ComposerLayoutSettings />}
        sidebarNavigationSettings={<SidebarNavigationSettings betterT3 />}
        hiddenSidebarSettings={<HiddenSidebarSettings />}
        languageControl={
          <div id="better-t3-interface-language">
            <InterfaceLanguageSettings />
          </div>
        }
        introduction={
          <BetterT3SettingsIntroduction
            deviceInitialization={deviceSettings.initialization}
            environmentInitialization={null}
            translate={translator.message}
          />
        }
      />
    );
  }
  return (
    <SelectedEnvironmentBetterT3SettingsPanel
      category={category}
      environment={selectedEnvironment}
      environmentOptions={environmentOptions}
      deviceInitialization={deviceSettings.initialization}
      onEnvironmentChange={(environmentId) => setChoice({ environmentId, hash })}
    />
  );
}
