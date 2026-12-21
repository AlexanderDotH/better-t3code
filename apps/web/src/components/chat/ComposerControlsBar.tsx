import {
  ContextWindowPicker,
  shouldRenderContextWindowControl,
  type ContextWindowPickerProps,
} from "./ContextWindowPicker";
import type { ContextWindowSelector } from "@t3tools/contracts";
import type { ComposerMode } from "@t3tools/contracts";
import type { ChatComposerProps } from "./ChatComposer";
import { getTraitsSectionVisibility, TraitsPicker, type PromptUltrathink } from "./TraitsPicker";
import type { ProviderInstanceEntry } from "../../providerInstances";
import { type AppModelOption } from "../../modelSelection";
import { useGT, useMessages } from "gt-react";
import { CircleAlertIcon } from "lucide-react";
import { CompactComposerControlsMenu } from "./CompactComposerControlsMenu";
import { ComposerControl, ComposerControlSeparator } from "./ComposerControl";
import {
  ComposerFooterModeControls,
  ComposerModelPicker,
  type RuntimeModeOption,
} from "./ComposerFooterControls";
import {
  type EnvironmentId,
  type ModelSelection,
  type ProviderDriverKind,
  type ProviderInstanceId,
  type RuntimeMode,
  type ServerProvider,
} from "@t3tools/contracts";
import type { EffortDisplay } from "@t3tools/contracts/settings";
import { cn } from "~/lib/utils";
import { resolveComposerTraitsInput } from "./composerProviderState";
import { useApplyThreadModelPick } from "./useApplyThreadModelPick";
import { useStableCallback } from "../../hooks/useStableCallback";
import {
  ComposerEffortColumn,
  ComposerPickerFooter,
  describeComposerEffort,
} from "./ComposerModelEffort";
import type { useComposerProviderModel } from "./useComposerProviderModel";
import { resolveComposerControlsOwnership } from "./composerControlsOwnership";

/**
 * The composer footer controls: the model picker (which also holds effort, speed and
 * permissions), mode controls and the overflow menu for blocks that do not fit. Rendered in the
 * expanded footer or the resting controls host.
 */
// Model and effort share one trigger; it stays filled while its popup is open.
const MODEL_TRIGGER_STATES = "data-popup-open:bg-accent data-popup-open:text-foreground";

export function ComposerControlsBar(props: {
  onManualModelSelectionChange?: ((selection: ModelSelection) => void) | undefined;
  environmentId: EnvironmentId;
  workspaceCwd: string | null;
  routeKind: ChatComposerProps["routeKind"];
  routeThreadRef: ChatComposerProps["routeThreadRef"];
  draftId: ChatComposerProps["draftId"];
  selectedProvider: ProviderDriverKind;
  selectedInstanceId: ProviderInstanceId;
  selectedModel: string;
  selectedProviderModels: ServerProvider["models"];
  composerModelOptions: ReturnType<typeof useComposerProviderModel>["composerModelOptions"];
  reportedModelSelection: ChatComposerProps["reportedModelSelection"];
  routedModel: ChatComposerProps["routedModel"];
  promptUltrathink: PromptUltrathink;
  onPromptEdit: (edit: (prompt: string) => string) => void;
  effortDisplay: EffortDisplay;
  /** The strip under a new thread names the permissions, so the row does not repeat them. */
  permissionsShownInStrip: boolean;
  compatibleRuntimeMode: RuntimeMode;
  defaultRuntimeMode: RuntimeMode | undefined;
  compatibleRuntimeModeOptions: ReadonlyArray<RuntimeModeOption>;
  handleRuntimeModeChange: (mode: RuntimeMode) => void;
  narrowFooter: boolean;
  composerControlsCollapsed: boolean;
  composerControlsCompact: boolean;
  composerLayout?: "current" | "classic" | undefined;
  composerMode?: ComposerMode | undefined;
  onComposerModeChange?: ((mode: ComposerMode) => void) | undefined;
  planningEnabled?: boolean | undefined;
  planningDisabledReason?: string | null | undefined;
  deepPlanningDisabledReason?: string | null | undefined;
  contextWindowSelector?: ContextWindowSelector | undefined;
  autoReasoningEffort?: string | null | undefined;
  composerControlsHidden: boolean;
  restingHiddenBlockCount: number;
  iconOnlyBlockCount: number;
  showProviderUnavailable: boolean;
  providerSetupInstanceId: ProviderInstanceId | undefined;
  onOpenProviderSetup: ChatComposerProps["onOpenProviderSetup"];
  onAddProvider: (() => void) | undefined;
  providerCatalogPending: boolean;
  isSendBusy: boolean;
  multipleModelsEnabled: boolean;
  multipleModelSelections: ChatComposerProps["multipleModelSelections"];
  onMultipleModelSelectionsChange: ChatComposerProps["onMultipleModelSelectionsChange"];
  selectedModelSelection: ModelSelection;
  onProviderModelSelect: ChatComposerProps["onProviderModelSelect"];
  activeThreadModelSelection: ChatComposerProps["activeThreadModelSelection"];
  selectedModelForPickerWithCustomFallback: string;
  lockedProvider: ChatComposerProps["lockedProvider"];
  lockedContinuationGroupKey: string | null;
  providerInstanceEntries: ReadonlyArray<ProviderInstanceEntry>;
  keybindings: ChatComposerProps["keybindings"];
  modelOptionsByInstance: ReadonlyMap<ProviderInstanceId, ReadonlyArray<AppModelOption>>;
  terminalOpen: boolean;
  modelPickerOpen: boolean;
  onModelPickerOpenChange: (open: boolean) => void;
  modelPickerIconClassName: string | undefined;
  getModelDisabledReason: ChatComposerProps["getModelDisabledReason"];
}) {
  const {
    environmentId,
    routeKind,
    routeThreadRef,
    draftId,
    selectedProvider,
    selectedInstanceId,
    selectedModel,
    selectedProviderModels,
    composerModelOptions,
    reportedModelSelection,
    routedModel,
    promptUltrathink,
    onPromptEdit,
    compatibleRuntimeMode,
    defaultRuntimeMode,
    compatibleRuntimeModeOptions,
    handleRuntimeModeChange,
    narrowFooter,
    composerControlsCollapsed,
    composerControlsHidden,
    restingHiddenBlockCount: measuredHiddenBlockCount,
    iconOnlyBlockCount,
    showProviderUnavailable,
    providerSetupInstanceId,
    onOpenProviderSetup,
    onAddProvider,
    providerCatalogPending,
    isSendBusy,
    multipleModelsEnabled,
    multipleModelSelections,
    onMultipleModelSelectionsChange,
    selectedModelSelection,
    onProviderModelSelect,
    activeThreadModelSelection,
    selectedModelForPickerWithCustomFallback,
    lockedProvider,
    lockedContinuationGroupKey,
    providerInstanceEntries,
    keybindings,
    modelOptionsByInstance,
    terminalOpen,
    modelPickerOpen,
    onModelPickerOpenChange,
    modelPickerIconClassName,
    getModelDisabledReason,
  } = props;
  const classic = props.composerLayout === "classic";
  const accessMatchesDefault = compatibleRuntimeMode === defaultRuntimeMode;
  const {
    accessDisplay,
    showModeBlock,
    hiddenBlockCount: restingHiddenBlockCount,
    hiddenBlockIds: hiddenRestingBlockIds,
    overflowShowsPermissions,
    pickerOwnsModeShortcut,
  } = resolveComposerControlsOwnership({
    matchesDefault: accessMatchesDefault || props.permissionsShownInStrip,
    collapsed: composerControlsCollapsed,
    layout: props.composerLayout,
    compact: props.composerControlsCompact,
    measuredHiddenBlockCount,
  });
  const controlSize = composerControlsCollapsed ? "xs" : "sm";
  const gt = useGT();
  const m = useMessages();
  const applyThreadModelPick = useApplyThreadModelPick();
  const applyRouteThreadModelPick = useStableCallback(() => applyThreadModelPick(routeThreadRef));
  const contextWindowProps = {
    provider: selectedProvider,
    instanceId: selectedInstanceId,
    ...(routeKind === "server" ? { threadRef: routeThreadRef } : {}),
    ...(routeKind === "draft" && draftId ? { draftId } : {}),
    model: selectedModel,
    models: selectedProviderModels,
    modelOptions: composerModelOptions?.[selectedInstanceId],
    size: controlSize,
    isComposerOwned: true,
    hidden: composerControlsHidden,
    ...(props.onManualModelSelectionChange
      ? { onManualModelSelectionChange: props.onManualModelSelectionChange }
      : {}),
  } satisfies ContextWindowPickerProps;
  const showContextWindowPicker =
    (routeKind === "server" || draftId !== null) &&
    props.contextWindowSelector === "better-t3" &&
    shouldRenderContextWindowControl(contextWindowProps);
  const traitsInput = resolveComposerTraitsInput({
    onManualModelSelectionChange: props.onManualModelSelectionChange,
    provider: selectedProvider,
    instanceId: selectedInstanceId,
    ...(routeKind === "server"
      ? { threadRef: routeThreadRef, onDraftModelOptionsChange: applyRouteThreadModelPick }
      : {}),
    ...(routeKind === "draft" && draftId ? { draftId } : {}),
    model: selectedModel,
    models: selectedProviderModels,
    modelOptions: composerModelOptions?.[selectedInstanceId],
    reportedModelSelection,
    autoReasoningEffort: props.autoReasoningEffort,
    hideContextWindow: showContextWindowPicker,
    promptUltrathink,
    onPromptEdit,
  });
  const effort = describeComposerEffort(traitsInput, props.effortDisplay, controlSize, m);
  // Classic keeps traits out of the model picker, so they need their own control.
  const showClassicTraits =
    classic &&
    traitsInput !== null &&
    getTraitsSectionVisibility({ ...traitsInput, resolve: m }).hasAnyControls;
  const restingBlockDefs = showModeBlock
    ? [
        {
          id: "mode",
          content: (
            <ComposerFooterModeControls
              runtimeMode={compatibleRuntimeMode}
              runtimeModeOptions={compatibleRuntimeModeOptions}
              size={controlSize}
              hidden={composerControlsHidden || restingHiddenBlockCount > 0}
              accessDisplay={accessDisplay}
              emphasized={!accessMatchesDefault}
              onRuntimeModeChange={handleRuntimeModeChange}
            />
          ),
        },
      ]
    : [];
  // Its own element, so typing (which rebuilds the controls around it) leaves it cached.
  const showInteractionModeInOverflow =
    props.composerControlsCompact && props.onComposerModeChange !== undefined;
  const showOverflow = hiddenRestingBlockIds.length > 0 || showInteractionModeInOverflow;
  const composerModelPicker = (
    <ComposerModelPicker
      environmentId={environmentId}
      workspaceCwd={props.workspaceCwd}
      compact={false}
      isComposerOwned
      // The trigger grows away from this edge when its model or effort label changes.
      popupAlign={classic || composerControlsCollapsed ? "start" : "end"}
      disabled={providerCatalogPending || isSendBusy}
      multipleModelsEnabled={multipleModelsEnabled}
      multipleModelSelections={multipleModelSelections}
      onMultipleModelSelectionsChange={onMultipleModelSelectionsChange}
      selectedModelSelection={selectedModelSelection}
      onProviderModelSelect={onProviderModelSelect}
      activeInstanceId={
        providerCatalogPending
          ? (activeThreadModelSelection?.instanceId ?? selectedInstanceId)
          : selectedInstanceId
      }
      model={
        providerCatalogPending
          ? (activeThreadModelSelection?.model ?? selectedModelForPickerWithCustomFallback)
          : selectedModelForPickerWithCustomFallback
      }
      lockedProvider={lockedProvider}
      lockedContinuationGroupKey={lockedContinuationGroupKey}
      instanceEntries={providerInstanceEntries}
      keybindings={keybindings}
      modelOptionsByInstance={modelOptionsByInstance}
      size={controlSize}
      triggerClassName={cn(
        "group/model-trigger",
        MODEL_TRIGGER_STATES,
        composerControlsCollapsed ? "min-w-13 shrink text-xs!" : "min-w-13",
        narrowFooter &&
          "@max-[12rem]/composer-controls:px-1 @max-[12rem]/composer-controls:text-xs!",
        narrowFooter &&
          (showContextWindowPicker
            ? "@max-[10rem]/composer-controls:[&_[data-chat-provider-model-picker-icon]]:hidden"
            : "@max-[6rem]/composer-controls:[&_[data-chat-provider-model-picker-icon]]:hidden"),
      )}
      triggerRoutedModel={
        routedModel?.instanceId === selectedInstanceId && routedModel.model === selectedModel
          ? routedModel.routedModel
          : undefined
      }
      triggerSuffix={classic ? undefined : effort.suffix}
      triggerDetail={classic ? null : effort.detail}
      {...(classic
        ? {}
        : {
            triggerShortcuts: pickerOwnsModeShortcut
              ? "composer.effort composer.mode"
              : "composer.effort",
          })}
      effortColumn={classic ? undefined : <ComposerEffortColumn traits={traitsInput} />}
      footer={
        classic ? undefined : (
          <ComposerPickerFooter
            traits={traitsInput}
            permissions={{
              runtimeMode: compatibleRuntimeMode,
              runtimeModeOptions: compatibleRuntimeModeOptions,
              onRuntimeModeChange: handleRuntimeModeChange,
            }}
          />
        )
      }
      terminalOpen={terminalOpen}
      open={modelPickerOpen}
      instanceIndicatorBackground={
        composerControlsCollapsed
          ? "color-mix(in srgb, var(--chat-composer-glass-surface) var(--glass-opacity), transparent)"
          : "var(--contrast-input)"
      }
      {...(modelPickerIconClassName
        ? { activeProviderIconClassName: modelPickerIconClassName }
        : {})}
      onOpenChange={onModelPickerOpenChange}
      getModelDisabledReason={getModelDisabledReason}
      onOpenProviderSetup={onOpenProviderSetup}
      {...(onAddProvider ? { onAddProvider } : {})}
    />
  );
  return showProviderUnavailable ? (
    <ComposerControl
      type="button"
      disabled={!providerSetupInstanceId}
      onClick={() => {
        if (providerSetupInstanceId) {
          onOpenProviderSetup(providerSetupInstanceId);
        }
      }}
      data-chat-provider-unavailable="true"
      className="shrink-0"
    >
      <CircleAlertIcon className="size-4" />
      {providerSetupInstanceId ? gt`Open provider settings` : gt`No provider available`}
    </ComposerControl>
  ) : (
    <>
      {narrowFooter && showContextWindowPicker ? (
        <div
          data-footer-action="model-group"
          className="flex min-w-0 items-center rounded-(--control-radius) bg-foreground/5"
        >
          {composerModelPicker}
          <div data-composer-fixed-controls className="flex shrink-0 items-center">
            <span aria-hidden className="h-3.5 w-px bg-foreground/15" />
            <ContextWindowPicker {...contextWindowProps} compact />
          </div>
        </div>
      ) : (
        composerModelPicker
      )}
      {showClassicTraits && traitsInput ? (
        <div
          data-composer-fixed-controls
          data-footer-action="traits"
          className={narrowFooter ? "flex shrink-0 items-center" : "contents"}
        >
          {narrowFooter && showContextWindowPicker ? (
            <ComposerControlSeparator size={controlSize} />
          ) : null}
          <TraitsPicker
            {...traitsInput}
            size={controlSize}
            hidden={composerControlsHidden}
            triggerClassName={
              narrowFooter
                ? "@max-[24rem]/composer-controls:[&_[data-composer-control-label]]:hidden"
                : ""
            }
          />
        </div>
      ) : null}
      {!narrowFooter && showClassicTraits && showContextWindowPicker ? (
        <ComposerControlSeparator size={controlSize} />
      ) : null}
      {!narrowFooter && showContextWindowPicker ? (
        <ContextWindowPicker {...contextWindowProps} />
      ) : null}

      <>
        {restingBlockDefs.map((def, index) => {
          const hidden = index >= restingBlockDefs.length - restingHiddenBlockCount;
          return (
            <div
              key={def.id}
              data-resting-block={def.id}
              data-composer-block-icon-only={
                index >= restingBlockDefs.length - iconOnlyBlockCount ? "true" : "false"
              }
              aria-hidden={hidden || undefined}
              inert={hidden || undefined}
              className={cn(
                "flex w-max min-w-max shrink-0 items-center gap-1",
                hidden && "pointer-events-none invisible absolute",
                index >= restingBlockDefs.length - iconOnlyBlockCount &&
                  "[&_[data-composer-control-label]]:pointer-events-none [&_[data-composer-control-label]]:invisible [&_[data-composer-control-label]]:absolute [&_[data-composer-control-label]]:w-max [&_[data-composer-control-label]]:max-w-none [&_[data-composer-control-compact-icon]]:[visibility:inherit] [&_[data-composer-control-compact-icon]]:relative",
              )}
            >
              {def.content}
            </div>
          );
        })}
        <div
          data-resting-controls-overflow
          aria-hidden={!showOverflow || undefined}
          inert={!showOverflow || undefined}
          className={cn(
            "min-w-0 shrink-0",
            !showOverflow && "pointer-events-none invisible absolute",
          )}
        >
          <CompactComposerControlsMenu
            runtimeMode={compatibleRuntimeMode}
            runtimeModeOptions={compatibleRuntimeModeOptions}
            size={controlSize}
            hidden={composerControlsHidden || !showOverflow}
            composerMode={props.composerMode}
            showInteractionModeToggle={showInteractionModeInOverflow}
            planningEnabled={props.planningEnabled}
            planningDisabledReason={props.planningDisabledReason}
            deepPlanningDisabledReason={props.deepPlanningDisabledReason}
            onComposerModeChange={props.onComposerModeChange}
            // Permissions join the overflow only when their normal home is in it.
            showPermissions={overflowShowsPermissions}
            onRuntimeModeChange={handleRuntimeModeChange}
          />
        </div>
      </>
    </>
  );
}
