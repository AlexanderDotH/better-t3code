import { supportsAutoReasoningEvaluationProvider } from "@t3tools/client-runtime/provider-selection";
import {
  CHAT_VISUAL_MODES,
  MAX_SIDEBAR_AUTO_SETTLE_AFTER_DAYS,
  MAX_PROJECT_THREAD_PREVIEW_COUNT,
  MIN_SIDEBAR_AUTO_SETTLE_AFTER_DAYS,
  MIN_PROJECT_THREAD_PREVIEW_COUNT,
  CardSwitchStyle,
  ReplyPresentation,
  type BetterT3FeatureControlStateV1,
  type BetterT3FeatureId,
  type ChatVisualMode,
  type ClientSettingsPatch,
  type ContextWindowSelector,
  type EnvironmentId,
  type ModelSelection,
  type ModelSelectionPurpose,
  type ServerProvider,
  type ServerSettingsPatch,
  type SidebarProjectSortOrder,
  type SidebarThreadSortOrder,
  type UnifiedSettings,
  type VoiceInputOutputLanguage,
} from "@t3tools/contracts";
import { isFetchCapableProvider } from "@t3tools/shared/fetchMode";
import type { InterfaceTranslator } from "@t3tools/shared/interfaceLanguage";
import {
  createModelSelection,
  stripAutoReasoning,
  supportsModelSelectionPurpose,
  resolveContextCompactionModel,
} from "@t3tools/shared/model";
import { Link } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { type ReactNode } from "react";
import { ChatVisualModeSyncNotice } from "./ChatVisualModeSyncNotice";
import { useChatVisualMode, useSetChatVisualMode } from "../../chatVisualModeSync";
import { updateClientSettings, useClientSettings } from "../../hooks/useSettings";
import { getCustomModelOptionsByInstance } from "../../modelSelection";
import {
  applyProviderInstanceSettings,
  deriveProviderInstanceEntries,
  sortProviderInstanceEntries,
  type ProviderInstanceEntry,
} from "../../providerInstances";
import { useProjectThreadPreviewCount } from "../../projectThreadPreviewSync";
import { ProviderModelPicker } from "../chat/ProviderModelPicker";
import { cardSwitchStyleCopy } from "./CardSwitchStyleExample";
import { Button } from "../ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
type BetterT3SettingsPatch = ClientSettingsPatch & ServerSettingsPatch;
type Translate = InterfaceTranslator["message"];
const WEB_BETTER_T3_PREPARED_CONTROL_IDS = [
  "agent.contextCompactionModel",
  "agent.fetchModel",
  "agent.autoReasoningModel",
  "knowledge.projectIndexingDecisionModel",
  "agent.parallelPlanReviewer",
  "agent.deepPlanReviewModel",
  "chat.presentation",
  "chat.replyPresentation",
  "chat.cardSwitchStyle",
  "chat.contextWindowSelector",
  "chat.previewCount",
  "chat.sorting",
  "chat.settling",
  "voice.outputLanguage",
] as const satisfies ReadonlyArray<BetterT3FeatureId>;
type WebBetterT3PreparedControlId = (typeof WEB_BETTER_T3_PREPARED_CONTROL_IDS)[number];
type BetterT3ScalarControlUpdate =
  | {
      readonly id: "chat.contextWindowSelector";
      readonly value: ContextWindowSelector;
    }
  | {
      readonly id: "chat.sorting.projects";
      readonly value: SidebarProjectSortOrder;
    }
  | {
      readonly id: "chat.sorting.threads";
      readonly value: SidebarThreadSortOrder;
    }
  | {
      readonly id: "chat.settling.days";
      readonly value: number | null;
    }
  | {
      readonly id: "chat.settling.onMerge";
      readonly value: boolean;
    }
  | {
      readonly id: "voice.outputLanguage";
      readonly value: VoiceInputOutputLanguage;
    };
const SETTLE_DAY_OPTIONS = [1, 3, 7, 14, 30, 90] as const;
const acceptsAnyProvider = () => true;
export function buildBetterT3ScalarControlPatch(
  update: BetterT3ScalarControlUpdate,
): BetterT3SettingsPatch {
  switch (update.id) {
    case "chat.contextWindowSelector":
      return { contextWindowSelector: update.value };
    case "chat.sorting.projects":
      return { sidebarProjectSortOrder: update.value };
    case "chat.sorting.threads":
      return { sidebarThreadSortOrder: update.value };
    case "chat.settling.days":
      return { sidebarAutoSettleAfterDays: update.value };
    case "chat.settling.onMerge":
      return { sidebarAutoSettleOnMerge: update.value };
    case "voice.outputLanguage":
      return { voiceInputOutputLanguage: update.value };
  }
}
function availableFeature(
  features: ReadonlyArray<BetterT3FeatureControlStateV1>,
  featureId: BetterT3FeatureId,
): boolean {
  return (
    features.find((feature) => feature.descriptor.id === featureId)?.availability.state ===
    "available"
  );
}
function selectableProviderEntries(
  settings: UnifiedSettings,
  providers: ReadonlyArray<ServerProvider>,
  predicate: (provider: ServerProvider) => boolean,
  purpose: ModelSelectionPurpose,
): ReadonlyArray<ProviderInstanceEntry> {
  const filteredProviders = providers.filter(
    (provider) => provider.enabled && provider.models.length > 0 && predicate(provider),
  );
  return sortProviderInstanceEntries(
    applyProviderInstanceSettings(deriveProviderInstanceEntries(filteredProviders), settings, null),
  ).filter(
    (entry) =>
      entry.enabled && entry.models.some((model) => supportsModelSelectionPurpose(model, purpose)),
  );
}
export { supportsAutoReasoningEvaluationProvider } from "@t3tools/client-runtime/provider-selection";
export function buildAutoReasoningModelSelectionPatch(
  selection: ModelSelection | null,
): ServerSettingsPatch {
  return {
    autoReasoningModelSelection: selection === null ? null : stripAutoReasoning(selection),
  };
}
export function buildProjectIndexingDecisionModelSelectionPatch(
  selection: ModelSelection | null,
): ServerSettingsPatch {
  return {
    projectIndexingDecisionModelSelection:
      selection === null ? null : stripAutoReasoning(selection),
  };
}
function firstSelectableModel(
  entry: ProviderInstanceEntry,
  purpose: ModelSelectionPurpose,
): string | null {
  return (
    entry.models.find((model) => model.isDefault && supportsModelSelectionPurpose(model, purpose))
      ?.slug ??
    entry.models.find((model) => supportsModelSelectionPurpose(model, purpose))?.slug ??
    null
  );
}
export function resolveBetterT3ModelSelection(
  entries: ReadonlyArray<ProviderInstanceEntry>,
  preferred: ModelSelection | null,
  purpose: ModelSelectionPurpose = "agent",
): ModelSelection | null {
  const preferredModel = preferred?.model ?? null;
  const preferredEntry = preferred
    ? entries.find((entry) => entry.instanceId === preferred.instanceId)
    : undefined;
  if (preferredEntry) {
    const selectedModel = preferredEntry.models.find(
      (model) => model.slug === preferredModel && supportsModelSelectionPurpose(model, purpose),
    );
    if (selectedModel && preferred) return stripAutoReasoning(preferred);
    const fallbackModel = firstSelectableModel(preferredEntry, purpose);
    if (fallbackModel) {
      return createModelSelection(preferredEntry.instanceId, fallbackModel);
    }
  }
  const fallbackEntry = entries[0];
  if (!fallbackEntry) return null;
  const fallbackModel = firstSelectableModel(fallbackEntry, purpose);
  return fallbackModel ? createModelSelection(fallbackEntry.instanceId, fallbackModel) : null;
}
function BetterT3ModelSelectionControl(props: {
  readonly environmentId: EnvironmentId;
  readonly featureId: BetterT3FeatureId;
  readonly settings: UnifiedSettings;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly selection: ModelSelection | null;
  readonly fallbackSelection: ModelSelection | null;
  readonly allowAutomatic: boolean;
  readonly automaticLabel?: string;
  readonly purpose: ModelSelectionPurpose;
  readonly disabled: boolean;
  readonly predicate: (provider: ServerProvider) => boolean;
  readonly translate: Translate;
  readonly onChange: (selection: ModelSelection | null) => void;
}) {
  const entries = selectableProviderEntries(
    props.settings,
    props.providers,
    props.predicate,
    props.purpose,
  );
  const resolvedSelection = resolveBetterT3ModelSelection(
    entries,
    props.selection ?? props.fallbackSelection,
    props.purpose,
  );
  const showStoredSelection =
    props.featureId === "agent.fetchModel" || props.featureId === "agent.deepPlanReviewModel";
  const displayedSelection = showStoredSelection ? props.selection : resolvedSelection;
  const activeInstanceId = displayedSelection?.instanceId ?? resolvedSelection?.instanceId;
  const unavailableModel =
    showStoredSelection &&
    displayedSelection !== null &&
    !entries.some(
      (entry) =>
        entry.instanceId === displayedSelection.instanceId &&
        entry.models.some(
          (model) =>
            model.slug === displayedSelection.model &&
            supportsModelSelectionPurpose(model, props.purpose),
        ),
    );
  if (!showStoredSelection && !resolvedSelection) {
    return (
      <span className="text-xs text-muted-foreground">
        {props.translate("settings.betterT3.value.unavailable")}
      </span>
    );
  }
  return (
    <fieldset
      disabled={props.disabled}
      aria-disabled={props.disabled}
      className="m-0 flex min-w-0 flex-wrap items-center justify-end gap-1.5 border-0 p-0 disabled:opacity-60"
    >
      {props.allowAutomatic ? (
        <Button
          size="xs"
          variant={props.selection === null ? "secondary" : "outline"}
          aria-pressed={props.selection === null}
          onClick={() => props.onChange(null)}
        >
          {props.automaticLabel ?? props.translate("settings.betterT3.value.automatic")}
        </Button>
      ) : null}
      {activeInstanceId ? (
        <ProviderModelPicker
          environmentId={props.environmentId}
          activeInstanceId={activeInstanceId}
          model={displayedSelection?.model ?? ""}
          lockedProvider={null}
          instanceEntries={entries}
          modelOptionsByInstance={getCustomModelOptionsByInstance(
            props.settings,
            props.providers,
            activeInstanceId,
            displayedSelection?.model ?? null,
            props.purpose,
          )}
          modelSelectionPurpose={props.purpose}
          disabled={props.disabled}
          triggerVariant="outline"
          triggerClassName="min-w-0 max-w-56 shrink-0 text-foreground/90 hover:text-foreground"
          triggerAriaLabel={props.translate(`betterT3.${props.featureId}.label`)}
          {...(showStoredSelection
            ? {
                fallbackToFirstModel: false,
                placeholder: props.translate("settings.betterT3.value.chooseModel"),
                ...(displayedSelection === null
                  ? { triggerLabel: props.translate("settings.betterT3.value.chooseModel") }
                  : unavailableModel
                    ? {
                        triggerLabel: `${displayedSelection.model} · ${props.translate("settings.betterT3.value.unavailable")}`,
                      }
                    : {}),
              }
            : {})}
          onInstanceModelChange={(instanceId, model) =>
            props.onChange(
              showStoredSelection &&
                props.selection?.instanceId === instanceId &&
                props.selection.model === model
                ? props.selection
                : createModelSelection(instanceId, model),
            )
          }
        />
      ) : (
        <Link
          to="/settings/providers"
          className="text-xs text-muted-foreground underline underline-offset-2"
        >
          {props.translate("knowledgeGraph.configureProvider")}
        </Link>
      )}
    </fieldset>
  );
}
function BetterT3SelectControl<Value extends string>(props: {
  readonly value: Value;
  readonly options: ReadonlyArray<{
    readonly value: Value;
    readonly label: string;
  }>;
  readonly ariaLabel: string;
  readonly disabled: boolean;
  readonly onChange: (value: Value) => void;
}) {
  return (
    <Select
      value={props.value}
      disabled={props.disabled}
      onValueChange={(value) => {
        const option = props.options.find((candidate) => candidate.value === value);
        if (option) props.onChange(option.value);
      }}
    >
      <SelectTrigger size="sm" className="w-36" aria-label={props.ariaLabel}>
        <SelectValue>
          {props.options.find((option) => option.value === props.value)?.label}
        </SelectValue>
      </SelectTrigger>
      <SelectPopup align="end">
        {props.options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}

export function BetterT3ReplyPresentationControl({ translate }: { readonly translate: Translate }) {
  const replyPresentation = useClientSettings((settings) => settings.replyPresentation);

  return (
    <BetterT3SelectControl<ReplyPresentation>
      value={replyPresentation}
      options={ReplyPresentation.literals.map((value) => ({
        value,
        label: translate(`settings.betterT3.replyPresentation.${value}`),
      }))}
      ariaLabel={translate("betterT3.chat.replyPresentation.label")}
      disabled={false}
      onChange={(replyPresentation) => updateClientSettings({ replyPresentation })}
    />
  );
}

function BetterT3CardSwitchStyleControl(props: {
  readonly value: CardSwitchStyle;
  readonly disabled: boolean;
  readonly translate: Translate;
  readonly onChange: (value: CardSwitchStyle) => void;
}) {
  const gt = useGT();
  return (
    <BetterT3SelectControl<CardSwitchStyle>
      value={props.value}
      options={CardSwitchStyle.literals.map((value) => ({
        value,
        label: cardSwitchStyleCopy(gt, value).label,
      }))}
      ariaLabel={props.translate("betterT3.chat.cardSwitchStyle.label")}
      disabled={props.disabled}
      onChange={props.onChange}
    />
  );
}

function ChatSortingControl(props: {
  readonly projectOrder: SidebarProjectSortOrder;
  readonly threadOrder: SidebarThreadSortOrder;
  readonly disabled: boolean;
  readonly translate: Translate;
  readonly updateSettings: (patch: BetterT3SettingsPatch) => void;
}) {
  const projectOptions: ReadonlyArray<{
    readonly value: SidebarProjectSortOrder;
    readonly label: string;
  }> = [
    { value: "updated_at", label: props.translate("settings.betterT3.value.updated") },
    { value: "created_at", label: props.translate("settings.betterT3.value.created") },
    { value: "manual", label: props.translate("settings.betterT3.value.manual") },
  ];
  const threadOptions: ReadonlyArray<{
    readonly value: SidebarThreadSortOrder;
    readonly label: string;
  }> = projectOptions.filter(
    (
      option,
    ): option is {
      readonly value: SidebarThreadSortOrder;
      readonly label: string;
    } => option.value !== "manual",
  );
  return (
    <div className="flex flex-wrap justify-end gap-1.5">
      <BetterT3SelectControl
        value={props.projectOrder}
        options={projectOptions}
        ariaLabel={props.translate("settings.betterT3.value.projectSort")}
        disabled={props.disabled}
        onChange={(value) =>
          props.updateSettings(
            buildBetterT3ScalarControlPatch({ id: "chat.sorting.projects", value }),
          )
        }
      />
      <BetterT3SelectControl
        value={props.threadOrder}
        options={threadOptions}
        ariaLabel={props.translate("settings.betterT3.value.threadSort")}
        disabled={props.disabled}
        onChange={(value) =>
          props.updateSettings(
            buildBetterT3ScalarControlPatch({ id: "chat.sorting.threads", value }),
          )
        }
      />
    </div>
  );
}
function ChatSettlingControl(props: {
  readonly days: number | null;
  readonly settleOnMerge: boolean;
  readonly disabled: boolean;
  readonly translate: Translate;
  readonly updateSettings: (patch: BetterT3SettingsPatch) => void;
}) {
  const supportedDays =
    props.days === null
      ? null
      : SETTLE_DAY_OPTIONS.includes(props.days as (typeof SETTLE_DAY_OPTIONS)[number])
        ? props.days
        : Math.min(
            MAX_SIDEBAR_AUTO_SETTLE_AFTER_DAYS,
            Math.max(MIN_SIDEBAR_AUTO_SETTLE_AFTER_DAYS, Math.round(props.days)),
          );
  const dayOptions = [
    ...new Set<number>([...SETTLE_DAY_OPTIONS, ...(supportedDays ? [supportedDays] : [])]),
  ]
    .sort((left, right) => left - right)
    .map((value) => ({
      value: String(value),
      label: props.translate("settings.betterT3.value.days", { count: value }),
    }));
  const options = [
    { value: "off", label: props.translate("settings.betterT3.value.off") },
    ...dayOptions,
  ];
  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      <BetterT3SelectControl
        value={supportedDays === null ? "off" : String(supportedDays)}
        options={options}
        ariaLabel={props.translate("betterT3.chat.settling.label")}
        disabled={props.disabled}
        onChange={(value) =>
          props.updateSettings(
            buildBetterT3ScalarControlPatch({
              id: "chat.settling.days",
              value: value === "off" ? null : Number(value),
            }),
          )
        }
      />
      <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
        {props.translate("settings.betterT3.value.settleOnMerge")}
        <Switch
          checked={props.settleOnMerge}
          disabled={props.disabled}
          aria-label={props.translate("settings.betterT3.value.settleOnMerge")}
          onCheckedChange={(checked) =>
            props.updateSettings(
              buildBetterT3ScalarControlPatch({
                id: "chat.settling.onMerge",
                value: Boolean(checked),
              }),
            )
          }
        />
      </label>
    </div>
  );
}
export function useBetterT3PreparedControls(input: {
  readonly environmentId: EnvironmentId;
  readonly settings: UnifiedSettings;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly features: ReadonlyArray<BetterT3FeatureControlStateV1>;
  readonly translate: Translate;
  readonly updateSettings: (patch: BetterT3SettingsPatch) => void;
}): Partial<Record<BetterT3FeatureId, ReactNode>> {
  const chatVisualMode = useChatVisualMode();
  const setChatVisualMode = useSetChatVisualMode();
  const { count: previewCount, setCount: setPreviewCount } = useProjectThreadPreviewCount();
  const scalarControlDisabled = (featureId: BetterT3FeatureId) =>
    !availableFeature(input.features, featureId);
  return {
    "agent.fetchModel": (
      <BetterT3ModelSelectionControl
        environmentId={input.environmentId}
        featureId="agent.fetchModel"
        settings={input.settings}
        providers={input.providers}
        selection={input.settings.fetchModelSelection}
        fallbackSelection={null}
        allowAutomatic
        purpose="text-generation"
        disabled={scalarControlDisabled("agent.fetchModel")}
        predicate={isFetchCapableProvider}
        translate={input.translate}
        onChange={(fetchModelSelection) => input.updateSettings({ fetchModelSelection })}
      />
    ),
    "agent.contextCompactionModel": (
      <BetterT3ModelSelectionControl
        environmentId={input.environmentId}
        featureId="agent.contextCompactionModel"
        settings={input.settings}
        providers={input.providers}
        selection={input.settings.contextCompactionModelSelection}
        fallbackSelection={
          resolveContextCompactionModel({
            selection: null,
            fallbackSelection: input.settings.textGenerationModelSelection,
            providers: input.providers,
          })?.selection ?? null
        }
        allowAutomatic
        purpose="context-compaction"
        disabled={scalarControlDisabled("agent.contextCompactionModel")}
        predicate={acceptsAnyProvider}
        translate={input.translate}
        onChange={(selection) =>
          input.updateSettings({
            contextCompactionModelSelection:
              selection === null ? null : stripAutoReasoning(selection),
          })
        }
      />
    ),
    "agent.autoReasoningModel": (
      <BetterT3ModelSelectionControl
        environmentId={input.environmentId}
        featureId="agent.autoReasoningModel"
        settings={input.settings}
        providers={input.providers}
        selection={input.settings.autoReasoningModelSelection}
        fallbackSelection={input.settings.textGenerationModelSelection}
        allowAutomatic
        purpose="decision"
        disabled={scalarControlDisabled("agent.autoReasoningModel")}
        predicate={acceptsAnyProvider}
        translate={input.translate}
        onChange={(autoReasoningModelSelection) =>
          input.updateSettings(buildAutoReasoningModelSelectionPatch(autoReasoningModelSelection))
        }
      />
    ),
    "knowledge.projectIndexingDecisionModel": (
      <BetterT3ModelSelectionControl
        environmentId={input.environmentId}
        featureId="knowledge.projectIndexingDecisionModel"
        settings={input.settings}
        providers={input.providers}
        selection={input.settings.projectIndexingDecisionModelSelection ?? null}
        fallbackSelection={input.settings.textGenerationModelSelection}
        allowAutomatic
        automaticLabel={input.translate("settings.betterT3.value.projectIndexDecisionOff")}
        purpose="decision"
        disabled={scalarControlDisabled("knowledge.projectIndexingDecisionModel")}
        predicate={acceptsAnyProvider}
        translate={input.translate}
        onChange={(projectIndexingDecisionModelSelection) =>
          input.updateSettings(
            buildProjectIndexingDecisionModelSelectionPatch(projectIndexingDecisionModelSelection),
          )
        }
      />
    ),
    "agent.parallelPlanReviewer": (
      <BetterT3ModelSelectionControl
        environmentId={input.environmentId}
        featureId="agent.parallelPlanReviewer"
        settings={input.settings}
        providers={input.providers}
        selection={input.settings.parallelPlanReviewModelSelection}
        fallbackSelection={input.settings.parallelPlanReviewModelSelection}
        allowAutomatic={false}
        purpose="text-generation"
        disabled={scalarControlDisabled("agent.parallelPlanReviewer")}
        predicate={supportsAutoReasoningEvaluationProvider}
        translate={input.translate}
        onChange={(parallelPlanReviewModelSelection) => {
          if (parallelPlanReviewModelSelection) {
            input.updateSettings({ parallelPlanReviewModelSelection });
          }
        }}
      />
    ),
    "agent.deepPlanReviewModel": (
      <BetterT3ModelSelectionControl
        environmentId={input.environmentId}
        featureId="agent.deepPlanReviewModel"
        settings={input.settings}
        providers={input.providers}
        selection={input.settings.deepPlanReviewModelSelection ?? null}
        fallbackSelection={null}
        allowAutomatic
        automaticLabel={input.translate("settings.betterT3.deepPlanReviewModel.default")}
        purpose="agent"
        disabled={scalarControlDisabled("agent.deepPlanReviewModel")}
        predicate={acceptsAnyProvider}
        translate={input.translate}
        onChange={(deepPlanReviewModelSelection) =>
          input.updateSettings({ deepPlanReviewModelSelection })
        }
      />
    ),
    "chat.presentation": (
      <div className="space-y-2">
        <BetterT3SelectControl<ChatVisualMode>
          value={chatVisualMode}
          options={CHAT_VISUAL_MODES.map((value) => ({
            value,
            label: input.translate(`settings.chatVisuals.${value}`),
          }))}
          ariaLabel={input.translate("betterT3.chat.presentation.label")}
          disabled={scalarControlDisabled("chat.presentation")}
          onChange={setChatVisualMode}
        />
        <ChatVisualModeSyncNotice translate={input.translate} />
      </div>
    ),
    "chat.replyPresentation": <BetterT3ReplyPresentationControl translate={input.translate} />,
    "chat.cardSwitchStyle": (
      <BetterT3CardSwitchStyleControl
        value={input.settings.cardSwitchStyle}
        disabled={scalarControlDisabled("chat.cardSwitchStyle")}
        translate={input.translate}
        onChange={(cardSwitchStyle) => input.updateSettings({ cardSwitchStyle })}
      />
    ),
    "chat.contextWindowSelector": (
      <BetterT3SelectControl<ContextWindowSelector>
        value={input.settings.contextWindowSelector}
        options={(["native", "better-t3"] as const).map((value) => ({
          value,
          label: input.translate(`settings.betterT3.value.${value}`),
        }))}
        ariaLabel={input.translate("betterT3.chat.contextWindowSelector.label")}
        disabled={scalarControlDisabled("chat.contextWindowSelector")}
        onChange={(value) =>
          input.updateSettings(
            buildBetterT3ScalarControlPatch({ id: "chat.contextWindowSelector", value }),
          )
        }
      />
    ),
    "chat.previewCount": (
      <BetterT3SelectControl
        value={String(previewCount)}
        options={Array.from(
          {
            length: MAX_PROJECT_THREAD_PREVIEW_COUNT - MIN_PROJECT_THREAD_PREVIEW_COUNT + 1,
          },
          (_, index) => {
            const value = MIN_PROJECT_THREAD_PREVIEW_COUNT + index;
            return { value: String(value), label: String(value) };
          },
        )}
        ariaLabel={input.translate("betterT3.chat.previewCount.label")}
        disabled={scalarControlDisabled("chat.previewCount")}
        onChange={(value) => setPreviewCount(Number(value))}
      />
    ),
    "chat.sorting": (
      <ChatSortingControl
        projectOrder={input.settings.sidebarProjectSortOrder}
        threadOrder={input.settings.sidebarThreadSortOrder}
        disabled={scalarControlDisabled("chat.sorting")}
        translate={input.translate}
        updateSettings={input.updateSettings}
      />
    ),
    "chat.settling": (
      <ChatSettlingControl
        days={input.settings.sidebarAutoSettleAfterDays}
        settleOnMerge={input.settings.sidebarAutoSettleOnMerge}
        disabled={scalarControlDisabled("chat.settling")}
        translate={input.translate}
        updateSettings={input.updateSettings}
      />
    ),
    "voice.outputLanguage": (
      <BetterT3SelectControl<VoiceInputOutputLanguage>
        value={input.settings.voiceInputOutputLanguage}
        options={(["native", "english"] as const).map((value) => ({
          value,
          label: input.translate(
            value === "native"
              ? "settings.betterT3.value.nativeLanguage"
              : "settings.betterT3.value.english",
          ),
        }))}
        ariaLabel={input.translate("betterT3.voice.outputLanguage.label")}
        disabled={scalarControlDisabled("voice.outputLanguage")}
        onChange={(value) =>
          input.updateSettings(
            buildBetterT3ScalarControlPatch({ id: "voice.outputLanguage", value }),
          )
        }
      />
    ),
  } satisfies Record<WebBetterT3PreparedControlId, ReactNode>;
}
