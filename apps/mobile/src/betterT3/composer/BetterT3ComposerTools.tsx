import { AsyncResult } from "effect/reactivity";
import { useGT, useMessages } from "gt-react-native";
import type { ReactNode } from "react";
import { ScrollView, View } from "react-native";

import { ComposerActionButton, ComposerInlineControl } from "../../components/ComposerToolbar";
import { Button } from "../../components/ui/Button";
import { ComposerModeControl } from "../../features/threads/ComposerModeControl";
import { ThreadContextMeter } from "../../features/threads/ThreadContextMeter";
import { RUNTIME_MODE_CHOICES } from "../../features/threads/thread-settings-options";
import type {
  BetterT3Composer,
  BetterT3ComposerModel,
  BetterT3ComposerProps,
} from "./useBetterT3Composer";

type ControlSize = "large" | "regular";

/** The drawer above the composer surface. It stays mounted so the mode shortcut keeps working while closed. */
export function BetterT3ComposerTools(
  props: Pick<BetterT3ComposerProps, "isDraft" | "serverConfig"> & {
    readonly composer: BetterT3Composer;
    readonly model: BetterT3ComposerModel;
    readonly visible: boolean;
    readonly size: ControlSize;
    readonly disabled: boolean;
    readonly editingQueuedRun: boolean;
    readonly hasDraftText: boolean;
    /** Controls the composer row has no room for. */
    readonly overflow: ReactNode;
    readonly compactControl: ReactNode;
    readonly onRestoreVoiceOriginal: (() => void) | undefined;
    readonly onOpenVoiceSettings: () => void;
  },
) {
  const gt = useGT();
  const { composer } = props;
  const { translator, draft, composerMode, preferencesResult, fetchEnabled } = composer;
  const showDraftActions =
    !draft.messageReply &&
    !props.editingQueuedRun &&
    props.serverConfig?.environment.capabilities.agentWorkflowVersion !== undefined;
  return (
    <ScrollView
      horizontal
      keyboardShouldPersistTaps="always"
      showsHorizontalScrollIndicator={false}
      fadingEdgeLength={16}
      className="grow-0 shrink-0"
      style={props.visible ? undefined : { display: "none" }}
      accessibilityElementsHidden={!props.visible}
      importantForAccessibility={props.visible ? "auto" : "no-hide-descendants"}
    >
      <View className="flex-row items-center gap-1">
        {props.overflow}
        {props.onRestoreVoiceOriginal ? (
          <ComposerActionButton
            size={props.size}
            accessibilityLabel={translator.message("chat.composer.voiceRestoreOriginal")}
            icon="arrow.uturn.backward"
            variant="secondary"
            disabled={props.disabled}
            onPress={props.onRestoreVoiceOriginal}
          />
        ) : null}
        {props.compactControl}
        {composer.contextMeterEnabled && composer.contextSnapshot && !props.isDraft ? (
          <ThreadContextMeter snapshot={composer.contextSnapshot} showRing />
        ) : null}
        {composer.fetchToggleOffered ? (
          <ComposerInlineControl
            size={props.size}
            accessibilityLabel={translator.message(
              fetchEnabled ? "mobile.thread.fetchOn" : "mobile.thread.fetchOff",
            )}
            label={translator.message(
              fetchEnabled ? "mobile.thread.fetchOn" : "mobile.thread.fetchOff",
            )}
            icon="magnifyingglass"
            iconOnly
            selected={fetchEnabled}
            showChevron={false}
            disabled={props.disabled || !AsyncResult.isSuccess(preferencesResult)}
            onPress={() => composer.savePreferences({ experimentalFetch: !fetchEnabled })}
          />
        ) : null}
        {!draft.messageReply &&
        (props.serverConfig?.environment.capabilities.agentWorkflowVersion !== undefined ||
          composerMode !== "default") ? (
          <ComposerModeControl
            mode={composerMode}
            disabled={props.disabled}
            iconOnly={false}
            size={props.size}
            onChange={composer.setComposerMode}
            unavailable={props.model.unavailableModes}
          />
        ) : null}
        <Button
          tone="text"
          label={gt`Voice`}
          disabled={props.disabled}
          onPress={props.onOpenVoiceSettings}
        />
        {showDraftActions && composer.canImprovePrompt && props.hasDraftText ? (
          <Button
            tone="text"
            label={translator.message("mobile.thread.improvePrompt")}
            disabled={props.disabled}
            onPress={() => void composer.improveDraft()}
          />
        ) : null}
        {showDraftActions ? (
          <Button
            tone="text"
            label={gt`Drafts`}
            disabled={props.disabled}
            onPress={() => composer.setDraftLibraryOpen(true)}
          />
        ) : null}
      </View>
    </ScrollView>
  );
}

export function BetterT3ComposerToolsToggle(props: {
  readonly composer: BetterT3Composer;
  readonly expanded: boolean;
  readonly size: ControlSize;
}) {
  const { composer } = props;
  return (
    <ComposerActionButton
      accessibilityLabel={composer.translator.message(
        props.expanded ? "mobile.composer.backToWriting" : "chat.composer.moreControls",
      )}
      expanded={props.expanded}
      icon={props.expanded ? "xmark" : "slider.horizontal.3"}
      onPress={() => composer.setToolsFor(props.expanded ? null : composer.composerDraftKey)}
      size={props.size}
      variant="quiet"
    />
  );
}

export function BetterT3ComposerRuntimeControl(
  props: Pick<BetterT3ComposerProps, "selectedThread"> & {
    readonly size: ControlSize;
    readonly iconOnly: boolean;
    readonly disabled: boolean;
    readonly onPress: () => void;
  },
) {
  const gt = useGT();
  const messages = useMessages();
  const runtime = RUNTIME_MODE_CHOICES.find(
    (choice) => choice.mode === props.selectedThread.runtimeMode,
  );
  const runtimeTitle = gt({ context: "agent permission mode setting" })`Runtime`;
  return (
    <ComposerInlineControl
      size={props.size}
      icon={props.selectedThread.runtimeMode === "full-access" ? "exclamationmark.shield" : "lock"}
      iconOnly={props.iconOnly}
      showChevron={false}
      tone={props.selectedThread.runtimeMode === "full-access" ? "warning" : undefined}
      label={runtime ? messages(runtime.label) : runtimeTitle}
      accessibilityLabel={
        runtime ? [runtimeTitle, messages(runtime.label)].join(", ") : runtimeTitle
      }
      disabled={props.disabled}
      onPress={props.onPress}
      maxWidth={156}
    />
  );
}
