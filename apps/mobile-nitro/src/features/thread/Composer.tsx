import { useAtomValue } from "@effect/atom-react";
import { formatComposerModelMention } from "@t3tools/client-runtime/composer-model-mentions";
import {
  isProviderSkillUserInvocable,
  resolveProviderSkillsForCwd,
} from "@t3tools/client-runtime/providerSkills";
import {
  type ActiveTurnComposerAction,
  composerRunsDraftLocally,
} from "@t3tools/client-runtime/state/composer-dispatch";
import type { ThreadPendingApproval } from "@t3tools/client-runtime/state/thread-requests";
import { parseCodexFeedbackCommand } from "@t3tools/client-runtime/state/threads";
import {
  pastedTextDisposition,
  replaceTextSelection,
  wouldTextPasteExceedLimit,
  PASTED_TEXT_ATTACHMENT_THRESHOLD_BYTES,
} from "@t3tools/client-runtime/text-paste";
import {
  type AssistantCitation,
  AuthOrchestrationOperateScope,
  type ChatAttachment,
  type ComposerContextRecord,
  type OrchestrationMessageContext,
  PROVIDER_SEND_TURN_MAX_INPUT_CHARS,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import {
  collectAssistantCitations,
  serializeAssistantCitation,
  withAssistantCitationComment,
} from "@t3tools/shared/assistantCitations";
import {
  collectComposerContextReferences,
  isInsideMarkdownCode,
  restoreAttachmentOnlyBootstrapPrompt,
} from "@t3tools/shared/composerContextReferences";
import {
  collectComposerInlineTokens,
  type ComposerInlineToken,
} from "@t3tools/shared/composerInlineTokens";
import {
  type ComposerTrigger,
  detectComposerTrigger,
  isClearComposerCommand,
  parseSideChatCommand,
  replaceTextRange,
} from "@t3tools/shared/composerTrigger";
import { isUsageLimitsCommand } from "@t3tools/shared/usageLimits";
import { trimMessageText } from "@t3tools/shared/model";
import { msg } from "gt-i18n";
import * as Cause from "effect/Cause";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Platform } from "nitro-ui-core";
import { LiquidGlassView } from "nitro-ui-glass";
import { type StackNavigationProp, useNavigation } from "nitro-ui-navigation";
import { Text, View } from "nitro-ui-renderer";

import { openAppLink } from "../../navigation/rootNavigation.ts";
import { useIsSplitExpanded } from "../../navigation/splitView.ts";
import { useIOSChromePosture, usesLargeIOSComposerControls } from "../../ui/chromePosture.ts";

import {
  availableRuntimeModes,
  openModelPicker,
  RUNTIME_MODE_CHOICES,
  useModelSummary,
  useThreadPicks,
} from "../modelPicker/ModelPicker.tsx";
import { isModelSelectionUnavailable } from "../modelPicker/modelOptions.ts";
import { ProviderIcon } from "../modelPicker/ProviderIcon.tsx";
import { armLiveActivityForLocalWork } from "../notifications/pushRegistration.ts";
import type { DetailRoutes } from "../../routes.ts";
import {
  addPastedImages,
  addPastedTextAttachment,
  attachmentSendBlockReason,
  clearDraftAttachments,
  type DraftAttachment,
  discardAttachmentFiles,
  pickDraftAttachments,
  previewDraftAttachments,
  removeDraftAttachment,
  restoreDraftAttachments,
  takeDraftAttachments,
  uploadAttachmentsForSend,
  useAttachmentUploadStatuses,
  useDraftAttachments,
} from "../../state/composerAttachments.ts";
import {
  clearComposerDraft,
  composerDraftContext,
  freshSessionAtom,
  readComposerDraft,
  restoreComposerDraft,
  setComposerDraftText,
  setFreshSessionPending,
  setKeepFullHistory,
  useComposerDraftsReady,
} from "../../state/composerDrafts.ts";
import { environmentPresentations } from "../../state/environments.ts";
import { preferencesAtom } from "../../state/preferences.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { serverEnvironment, useEnvironmentScope } from "../../state/server.ts";
import { declineForSend } from "../../state/threadRequests.ts";
import {
  endQueuedRunEdit,
  removeQueuedRunEditAttachment,
  saveQueuedRunEdit,
  type ThreadRunControls,
  useQueuedRunEdit,
  useQueuedRunEditSaving,
} from "../../state/threadRun.ts";
import { pendingReviewCommentsAtom, takeReviewComments } from "../../state/reviewComments.ts";
import {
  environmentProjects,
  environmentThreadShells,
  sendMessage,
  setComposerRuntimeMode,
} from "../../state/threads.ts";
import {
  ComposerEditor,
  type ComposerEditorHandle,
  type ComposerEditorState,
} from "../../ui/ComposerEditor.tsx";
import { useAppearanceTypography } from "../../ui/fonts.ts";
import { Icon } from "../../ui/Icon.tsx";
import { MenuOverlay } from "../../ui/MenuButton.tsx";
import { Pressable } from "../../ui/Pressable.tsx";
import { useTheme } from "../../ui/theme.ts";
import { showAlert } from "../../ui/uikit.ts";
import { openAttachment } from "../files/openAttachment.ts";
import { AttachButton, AttachmentStrip, CompactAttachment } from "./AttachmentStrip.tsx";
import {
  assistantCitationDraftWithinLimit,
  openAssistantCitationSheet,
} from "./AssistantCitationSheet.tsx";
import { CompactBeforeSendControl, useCompactBeforeSend } from "./CompactBeforeSend.tsx";
import { composerChips } from "./composerChips.ts";
import { nextComposerTextSize } from "./composerTextSize.logic.ts";
import {
  ComposerCommandMenu,
  type ComposerMenuEdit,
  useComposerWorkspace,
} from "./ComposerCommandMenu.tsx";
import {
  sendCodexFeedback,
  startSideChat,
  useComposerLocalCommands,
} from "./composerLocalCommands.ts";
import { ComposerFeedback } from "./ComposerFeedback.tsx";
import { ComposerUsageLimits } from "./ComposerUsageLimits.tsx";
import { useDictation } from "./dictation.ts";
import {
  type ComposerSendPresentation,
  FOLLOW_UP_ACTION_LABEL,
  FOLLOW_UP_ACTION_SUBTITLE,
} from "./sendPresentation.ts";
import { resolveComposerSendPresentation } from "./sendPresentation.ts";
import { useFormattingLocale, useMessages } from "../../i18n/messages.ts";
import { useThreadContentInsets } from "./embedWidth.ts";

const BUTTON = Platform.OS === "android" ? 48 : 44;
// About six lines before the draft scrolls inside the composer.
const MAX_INPUT_HEIGHT = 140;
// An expanded draft's text clears the pill's rounded edge.
const EXPANDED_TEXT_INSET = 14;

type Selection = { readonly start: number; readonly end: number };

function triggerAt(text: string, selection: Selection | null): ComposerTrigger | null {
  if (selection === null || selection.start !== selection.end) return null;
  const trigger = detectComposerTrigger(text, selection.end);
  return trigger !== null && !isInsideMarkdownCode(text, selection.end) ? trigger : null;
}

function sameTrigger(a: ComposerTrigger | null, b: ComposerTrigger | null): boolean {
  return (
    a === b ||
    (a !== null &&
      b !== null &&
      a.kind === b.kind &&
      a.query === b.query &&
      a.rangeStart === b.rangeStart &&
      a.rangeEnd === b.rangeEnd)
  );
}

function formatElapsed(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

function RoundButton(props: {
  readonly label: string;
  readonly icon: string;
  readonly onPress: () => void;
  readonly filled: boolean;
  readonly large?: boolean;
  readonly enabled?: boolean;
  readonly tone?: "danger";
  /** A native menu over the button, opened by a long press. */
  readonly menu?: React.ReactNode;
}) {
  const theme = useTheme();
  const enabled = props.enabled ?? true;
  const danger = props.tone === "danger";
  const sendSize = props.large ? 42 : 30;
  const sendIconSize = props.large ? 19 : 15;
  const iconSize = props.large ? 20 : 18;
  return (
    <View
      layout={{
        flexShrink: 0,
        width: props.filled && props.large ? 52 : BUTTON,
        height: BUTTON,
        justifyContent: "center",
        alignItems: "center",
      }}
    >
      {props.filled ? (
        <View
          layout={{
            width: sendSize,
            height: sendSize,
            justifyContent: "center",
            alignItems: "center",
          }}
          style={{
            background: !enabled
              ? theme.composerSendDisabled
              : danger
                ? theme.dangerBackground
                : theme.primary,
            cornerRadius: sendSize / 2,
          }}
        >
          <Icon
            name={props.icon}
            size={sendIconSize}
            color={!enabled ? theme.tertiary : danger ? theme.danger : theme.primaryForeground}
          />
        </View>
      ) : (
        <Icon
          name={props.icon}
          size={iconSize}
          color={enabled ? theme.foreground : theme.tertiary}
        />
      )}
      {enabled
        ? (props.menu ?? (
            <MenuOverlay
              accessibilityTitle={props.label}
              items={[]}
              onSelect={() => {}}
              onPress={props.onPress}
            />
          ))
        : null}
    </View>
  );
}

/** Send, with apps/mobile's long-press menu of follow-up modes while a turn runs. */
function SendButton(props: {
  readonly presentation: ComposerSendPresentation;
  readonly large?: boolean;
  readonly enabled: boolean;
  readonly onSend: (followUp?: ActiveTurnComposerAction) => void;
}) {
  const m = useMessages();
  const { presentation } = props;
  const actions = [presentation.action, presentation.alternate].filter(
    (action): action is ActiveTurnComposerAction => action !== null,
  );
  return (
    <RoundButton
      label={presentation.label}
      icon={presentation.icon}
      onPress={() => props.onSend()}
      filled
      large={props.large}
      enabled={props.enabled}
      menu={
        props.enabled && presentation.alternate !== null ? (
          <MenuOverlay
            accessibilityTitle={`${presentation.label} · ${m(msg("Choose how to send this message"))}`}
            items={actions.map((action) => ({
              id: action,
              title: m(FOLLOW_UP_ACTION_LABEL[action]),
              subtitle: m(FOLLOW_UP_ACTION_SUBTITLE[action]),
              group: "",
              on: action === presentation.action,
            }))}
            onSelect={(id) => props.onSend(id as ActiveTurnComposerAction)}
            onPress={() => props.onSend()}
          />
        ) : null
      }
    />
  );
}

function Waveform(props: { readonly levels: ReadonlyArray<number> }) {
  const theme = useTheme();
  return (
    <View layout={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 2, height: 24 }}>
      {props.levels.map((value, index) => (
        <View
          // Bars are positional: index is the slot, its height the level shifting through it.
          // oxlint-disable-next-line react/no-array-index-key
          key={index}
          layout={{ width: 3, height: 3 + value * 21 }}
          style={{ background: theme.secondary, cornerRadius: 1.5 }}
        />
      ))}
    </View>
  );
}

/** A line above the composer, as apps/mobile's floating notices; `onDismiss` adds its close button. */
function ComposerNotice(props: {
  readonly icon: string;
  readonly text: string;
  readonly detail?: string;
  readonly tone?: "danger";
  readonly onDismiss?: () => void;
}) {
  const theme = useTheme();
  const color = props.tone === "danger" ? theme.danger : theme.muted;
  return (
    <View
      layout={{
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        paddingLeft: 16,
        paddingRight: props.onDismiss ? 4 : 16,
      }}
    >
      <Icon name={props.icon} size={12} color={color} />
      <View layout={{ flex: 1, gap: 2, paddingTop: 4, paddingBottom: 4 }}>
        <Text fontSize={12} color={color}>
          {props.text}
        </Text>
        {props.detail ? (
          <Text fontSize={11} color={theme.tertiary} numberOfLines={2}>
            {props.detail}
          </Text>
        ) : null}
      </View>
      {props.onDismiss ? (
        <Pressable
          onPress={props.onDismiss}
          layout={{ width: BUTTON, height: BUTTON, justifyContent: "center", alignItems: "center" }}
        >
          <Icon name="xmark" size={11} color={theme.secondary} />
        </Pressable>
      ) : null}
    </View>
  );
}

function ModelChip(props: {
  readonly threadRef: ScopedThreadRef;
  readonly picks: ReturnType<typeof useThreadPicks>;
  readonly compact: boolean;
}) {
  const theme = useTheme();
  const summary = useModelSummary(props.picks);
  return (
    <View
      layout={{
        justifyContent: "center",
        flexDirection: "row",
        alignItems: "center",
        gap: 4,
        height: BUTTON,
        paddingLeft: 6,
        paddingRight: 6,
        // Only the spelled-out label truncates; shrinking the icon-only chip would clip it.
        flexShrink: props.compact ? 0 : 1,
        minWidth: BUTTON,
      }}
    >
      {summary.driver === null ? null : <ProviderIcon driver={summary.driver} size={16} />}
      {props.compact ? null : (
        <Text
          fontSize={13}
          color={theme.foreground}
          numberOfLines={1}
          iosRenderer="core-text"
          ellipsizeMode="tail"
          layout={{ flexShrink: 1 }}
        >
          {summary.effortLabel ? `${summary.label} · ${summary.effortLabel}` : summary.label}
        </Text>
      )}
      <Icon name="chevron.down" size={10} color={theme.secondary} />
      <MenuOverlay
        accessibilityTitle={summary.label}
        items={[]}
        onSelect={() => {}}
        onPress={() => openModelPicker(props.threadRef)}
      />
    </View>
  );
}

const MODE_ICONS = {
  "approval-required": "lock",
  "auto-accept-edits": "checkmark.shield",
  auto: "exclamationmark.shield",
  "full-access": "lock.open",
} as const;

function RuntimeModeButton(props: {
  readonly threadRef: ScopedThreadRef;
  readonly picks: ReturnType<typeof useThreadPicks>;
  readonly enabled: boolean;
}) {
  const theme = useTheme();
  const m = useMessages();
  const { runtimeMode } = props.picks;
  const choices = availableRuntimeModes(props.picks);
  const title = m(msg({ context: "agent permission mode setting" })`Runtime`);
  const currentLabel = RUNTIME_MODE_CHOICES.find((choice) => choice.mode === runtimeMode)?.label;
  return (
    <View
      layout={{
        width: BUTTON,
        height: BUTTON,
        flexShrink: 0,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Icon
        name={MODE_ICONS[runtimeMode]}
        size={18}
        color={props.enabled ? theme.foreground : theme.iconMuted}
      />
      {props.enabled && choices.length > 0 ? (
        <MenuOverlay
          accessibilityTitle={currentLabel ? `${title} · ${m(currentLabel)}` : title}
          items={choices.map((choice) => ({
            id: choice.mode,
            title: m(choice.label),
            group: "",
            on: choice.mode === runtimeMode,
          }))}
          onSelect={(id) => {
            const choice = choices.find((entry) => entry.mode === id);
            if (choice && choice.mode !== runtimeMode) {
              setComposerRuntimeMode(props.threadRef, choice.mode);
            }
          }}
        />
      ) : null}
    </View>
  );
}

// Each mounted thread composer, so the queue sheet's Edit and quote actions can update its draft.
const draftLoaders = new Map<string, (text: string) => void>();
const citationInserters = new Map<string, (citation: AssistantCitation) => void>();

const draftKeyOf = (ref: ScopedThreadRef) => `${ref.environmentId}:${ref.threadId}`;

/** Puts `text` in the thread's composer, if it is on screen. */
export function loadComposerDraft(ref: ScopedThreadRef, text: string): void {
  draftLoaders.get(draftKeyOf(ref))?.(text);
}

/** Puts `text` in the thread's composer now if it is on screen, else its saved draft. */
export function queueComposerDraft(ref: ScopedThreadRef, text: string): void {
  const loader = draftLoaders.get(draftKeyOf(ref));
  if (loader) loader(text);
  else setComposerDraftText(draftKeyOf(ref), text);
}

/** Inserts an assistant citation chip into the thread's composer and focuses it. */
export function insertComposerCitation(ref: ScopedThreadRef, citation: AssistantCitation): void {
  const inserter = citationInserters.get(draftKeyOf(ref));
  if (inserter) {
    inserter(citation);
    return;
  }
  const key = draftKeyOf(ref);
  const current = readComposerDraft(key).text;
  const prefix = current.length > 0 && !/\s$/.test(current) ? " " : "";
  const next = `${current}${prefix}${serializeAssistantCitation(citation)} `;
  if (assistantCitationDraftWithinLimit(next)) setComposerDraftText(key, next);
}

/** The thread's glass composer: a growing multi-line draft, dictation and send. */
export function Composer(props: {
  readonly threadRef: ScopedThreadRef;
  readonly bottomInset: number;
  /**
   * Sends somewhere other than the thread (a new-thread draft); resolves an error or null. The
   * attachments are not uploaded yet, and on null their files belong to the receiver.
   */
  readonly onSend?: (
    text: string,
    attachments: ReadonlyArray<DraftAttachment>,
    /** The records the text's mention chips name. */
    context: OrchestrationMessageContext | undefined,
  ) => Promise<string | null>;
  readonly placeholder?: string;
  /** True when the thread's workspace folder is missing; blocks sending new messages. */
  readonly workspaceMissing?: boolean;
  /** Shown above the draft, like apps/mobile's new-task context controls. */
  readonly accessory?: React.ReactNode;
  readonly onFocusChange?: (focused: boolean) => void;
  /** An existing thread's run: Stop, Resume, the send-mode menu and approvals a send declines. */
  readonly run?: {
    readonly controls: ThreadRunControls;
    /** Approvals a send declines first (none while a question is open). */
    readonly approvals: ReadonlyArray<ThreadPendingApproval>;
    readonly onStop: () => void;
    readonly onResume: () => Promise<void>;
  };
}) {
  const theme = useTheme();
  const { uiFonts, appearance } = useAppearanceTypography();
  const fontSize = appearance.baseFontSize;
  const lineHeight = Math.round(fontSize * 1.44);
  const textInset = (BUTTON - lineHeight) / 2;
  const minMeasurableWidth = 3 * fontSize;
  const m = useMessages();
  const sides = useThreadContentInsets();
  const splitExpanded = useIsSplitExpanded();
  const chromePosture = useIOSChromePosture();
  const usesLargeControls =
    Platform.OS === "ios" && usesLargeIOSComposerControls(chromePosture, splitExpanded);
  // apps/mobile's useComposerChrome: 9 pt around the large row, 2 pt above and below the regular one.
  const minHeight = usesLargeControls ? 62 : 48;
  const rowPadding = usesLargeControls ? 9 : Platform.OS === "android" ? 6 : 0;
  const [focused, setFocused] = useState(false);
  const rowPaddingVertical = focused
    ? 2
    : usesLargeControls
      ? 9
      : Platform.OS === "android"
        ? 6
        : 2;
  const pillRadius = minHeight / 2;
  // Matches apps/mobile's ComposerSurface: align large controls with iPad/Duo portrait sidebar picker.
  const duoPortraitOffset = chromePosture === "duo-unfolded-portrait" ? -3 : 0;
  const composerBottom =
    Platform.OS === "ios"
      ? Math.max(
          0,
          (usesLargeControls
            ? Math.max(props.bottomInset, 12) + 2
            : // apps/mobile's COMPOSER_BOTTOM_GUTTER. The folded Duo's native inset still drops the resting
              // composer level with its rail, so there this only shows above the keyboard.
              Math.max(props.bottomInset, 12) +
              (chromePosture === "phone" || chromePosture === "duo-folded" ? 6 : 0)) +
            duoPortraitOffset,
        )
      : props.bottomInset + 8;
  const navigation = useNavigation<StackNavigationProp<DetailRoutes>>();
  const editor = useRef<ComposerEditorHandle | null>(null);
  const composerKey = draftKeyOf(props.threadRef);
  const android = Platform.OS === "android";
  const [toolsFor, setToolsFor] = useState<string | null>(null);
  const showTools = toolsFor === composerKey;
  const [draft, setDraft] = useState(() => readComposerDraft(composerKey).text);
  const draftRef = useRef(draft);
  const selection = useRef<Selection | null>(null);
  // Changes only when the `/`, `$` or `@` word under the caret does, not on every keystroke.
  const [trigger, setTrigger] = useState<ComposerTrigger | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [usageOpenedAt, setUsageOpenedAt] = useState<number | null>(null);
  const [resuming, setResuming] = useState(false);
  const [uploading, setUploading] = useState(false);
  const { followUpBehavior, composerEnterBehavior } = useAtomValue(preferencesAtom);
  // The draft's fitted text height, whether it has its own row above the controls (apps/mobile's
  // expanded editor), and the width it had inline, so a draft that fits there collapses again.
  const [textSize, setTextSize] = useState({
    height: lineHeight,
    expanded: false,
    inlineWidth: 0,
  });
  const queuedEdit = useQueuedRunEdit(props.run ? props.threadRef : null);
  const savingEdit = useQueuedRunEditSaving(props.threadRef);
  const local = useComposerLocalCommands(props.threadRef, props.run !== undefined);
  const picks = useThreadPicks(props.threadRef);
  const { cwd } = useComposerWorkspace(props.threadRef, props.run !== undefined);
  // What the draft's `$skill` and `model:` mentions chip as.
  const skillLabels = new Map(
    (local.provider ? resolveProviderSkillsForCwd(local.provider, cwd) : [])
      .filter(isProviderSkillUserInvocable)
      .map((skill) => [skill.name, skill.displayName?.trim() || skill.name] as const),
  );
  const modelLabels = new Map(
    picks.options.map(
      (option) =>
        [
          formatComposerModelMention(option.selection.instanceId, option.selection.model),
          option.label,
        ] as const,
    ),
  );
  const locale = useFormattingLocale();
  const inlineTokens = useRef<ReadonlyArray<ComposerInlineToken>>([]);
  const chipsFor = (text: string) => {
    const result = composerChips({
      text,
      records: readComposerDraft(composerKey).records,
      skillLabels,
      modelLabels,
      theme,
      previous: inlineTokens.current,
      resolve: m,
      locale,
    });
    inlineTokens.current = result.inlineTokens;
    return result.chips;
  };
  const chipInputsKey = `${[...skillLabels].join()}\u0000${[...modelLabels].join()}`;
  const latestChipsFor = useRef(chipsFor);
  useLayoutEffect(() => {
    latestChipsFor.current = chipsFor;
  });
  // The native editor holds chips drawn from labels and colors that can load after its text.
  useEffect(() => {
    const text = draftRef.current;
    editor.current?.setChips(text, latestChipsFor.current(text));
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- re-chips only when those change
  }, [chipInputsKey, theme, m, locale]);

  const track = (text: string, range: Selection | null) => {
    selection.current = range;
    const next = triggerAt(text, range);
    setTrigger((current) => (sameTrigger(current, next) ? current : next));
  };

  const replaceDraft = (text: string, caret = text.length) => {
    draftRef.current = text;
    track(text, { start: caret, end: caret });
    setDraft(text);
    setComposerDraftText(composerKey, text);
    if (text === "") setTextSize((size) => ({ ...size, expanded: false }));
    editor.current?.setDocument(
      { text, selectionStart: caret, selectionEnd: caret },
      chipsFor(text),
    );
  };
  // The text and the mention records it named both leave with a send.
  const clearDraft = () => {
    replaceDraft("");
    clearComposerDraft(composerKey);
  };
  // Restore records before replacing the draft so chip sync resolves them instead of marking them unavailable.
  const restoreDraft = (text: string, records: ReadonlyArray<ComposerContextRecord>) => {
    restoreComposerDraft(composerKey, text, records);
    replaceDraft(text);
  };

  const latestMenuEdit = useRef<ComposerMenuEdit>(() => {});
  useLayoutEffect(() => {
    latestMenuEdit.current = (menuTrigger, replacement) => {
      const result = replaceTextRange(
        draftRef.current,
        menuTrigger.rangeStart,
        menuTrigger.rangeEnd,
        replacement,
      );
      replaceDraft(result.text, result.cursor);
    };
  });
  const [menuEdit] = useState(() => {
    const edit: ComposerMenuEdit = (menuTrigger, replacement) =>
      latestMenuEdit.current(menuTrigger, replacement);
    return edit;
  });

  const latestReplaceDraft = useRef(replaceDraft);
  useLayoutEffect(() => {
    latestReplaceDraft.current = replaceDraft;
  });

  // A composer that opened before the saved drafts were read takes its own once they are.
  const draftsReady = useComposerDraftsReady();
  useEffect(() => {
    if (!draftsReady || draftRef.current !== "") return;
    const saved = readComposerDraft(composerKey).text;
    if (saved !== "") latestReplaceDraft.current(saved);
  }, [draftsReady, composerKey]);
  const environmentId = props.threadRef.environmentId;
  const freshSession = useAtomValue(freshSessionAtom(composerKey));
  const connected = useAtomValue(
    environmentPresentations.presentationAtom(environmentId),
    (presentation) => presentation?.connection.phase === "connected",
  );
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const operateDenied = connected && !canOperate;
  const modelUnavailable =
    connected && isModelSelectionUnavailable(picks.config, picks.selection, picks.projectId);
  const attachments = useDraftAttachments(composerKey);
  const uploadStatuses = useAttachmentUploadStatuses();
  const hasServerConfig = useAtomValue(
    serverEnvironment.configValueAtom(environmentId),
    (config) => config !== null,
  );

  const dictation = useDictation({
    ownerKey: composerKey,
    label: props.run !== undefined ? m(msg("Thread")) : m(msg("New thread")),
    read: () => {
      const text = draftRef.current;
      return {
        ownerKey: composerKey,
        text,
        selection: selection.current ?? { start: text.length, end: text.length },
      };
    },
    commit: (text, nextSelection) => {
      const loader = draftLoaders.get(composerKey);
      if (loader) {
        replaceDraft(text, nextSelection.end);
      } else {
        setComposerDraftText(composerKey, text);
      }
    },
  });
  const phase = dictation.state.phase;
  const capturing = phase === "preparing" || phase === "recording";
  const transcribing = phase === "transcribing" || phase === "post-processing";
  const keptAttachments = queuedEdit?.existingAttachments ?? [];
  const attachmentBlock = attachmentSendBlockReason(
    environmentId,
    [...keptAttachments.map(({ id }) => ({ id })), ...attachments],
    uploadStatuses,
  );
  const reviewCommentCount = useAtomValue(pendingReviewCommentsAtom(props.threadRef), (comments) =>
    props.run === undefined ? 0 : comments.length,
  );
  const hasContent =
    draft.trim() !== "" ||
    attachments.length > 0 ||
    keptAttachments.length > 0 ||
    (queuedEdit === null && reviewCommentCount > 0);
  const workspaceBlocked = props.workspaceMissing === true && queuedEdit === null;
  const sendAllowed =
    !workspaceBlocked &&
    attachmentBlock === null &&
    !operateDenied &&
    !modelUnavailable &&
    !savingEdit &&
    !uploading;
  const canSend = hasContent && sendAllowed && !capturing && !transcribing;
  const controls = props.run?.controls;
  const redirectsApproval = (props.run?.approvals.length ?? 0) > 0;
  // `/side`, `/clear`, `/usage` and Codex's `/feedback` run here, so they never queue or steer.
  const draftRunsLocally = composerRunsDraftLocally({
    text: draft,
    holdsOnlyText: attachments.length === 0,
    sideChat: props.run !== undefined && props.onSend === undefined && !redirectsApproval,
    usageLimits: local.offersUsageLimits,
    codexFeedback: local.codexFeedback && !redirectsApproval,
    freshSession: local.offersFreshSession && !redirectsApproval,
  });
  const presentation = resolveComposerSendPresentation(
    {
      editingQueuedMessage: queuedEdit !== null,
      running: controls?.busy === true && !draftRunsLocally,
      canSteer: controls?.canSteer === true,
      followUpBehavior: redirectsApproval ? "steer" : followUpBehavior,
      deliveryDeferred: !draftRunsLocally && (!connected || (controls?.queuedCount ?? 0) > 0),
    },
    m,
  );
  const empty = !hasContent;
  const showStop = empty && controls?.interruptibleRunId != null && queuedEdit === null;
  const showResume =
    empty && !showStop && !workspaceBlocked && queuedEdit === null && controls?.canResume === true;
  const compaction = useCompactBeforeSend(props.threadRef, composerKey, {
    enabled:
      props.run !== undefined &&
      props.onSend === undefined &&
      connected &&
      queuedEdit === null &&
      !showResume &&
      !(freshSession && local.offersFreshSession),
    selection: picks.selection,
    config: picks.config,
    idle: controls?.busy !== true && (controls?.queuedCount ?? 0) === 0,
  });
  const failureText = (cause: Cause.Cause<unknown>) => Cause.pretty(cause).split("\n")[0] ?? null;

  // Attachments upload with their progress in the strip, then leave the draft with the text.
  const send = async (followUp?: ActiveTurnComposerAction, dictated = false) => {
    if (dictated ? !sendAllowed || !draftRef.current.trim() : !canSend) return;
    setError(null);
    const sending = attachments;
    const text = trimMessageText(draftRef.current);
    const records = composerDraftContext(composerKey, text);
    const approvals = props.run?.approvals ?? [];
    // A redirect's text answers its approval, so a command there is that text.
    const threadCommand =
      props.run !== undefined &&
      props.onSend === undefined &&
      queuedEdit === null &&
      approvals.length === 0;
    if (queuedEdit !== null && parseSideChatCommand(text)) {
      void showAlert(
        "Queued message not updated",
        "A queued message can't move to a side chat. Remove /side or /btw to save it.",
      );
      return;
    }
    if (local.offersUsageLimits && sending.length === 0 && isUsageLimitsCommand(text)) {
      clearDraft();
      setUsageOpenedAt(Date.now());
      return;
    }
    const sideChat = threadCommand ? parseSideChatCommand(text) : null;
    if (sideChat) {
      if (local.sideChatUnavailableReason !== null) {
        void showAlert("Side chat not started", local.sideChatUnavailableReason);
        return;
      }
      if (sideChat.prompt === "" && sending.length === 0 && records.length === 0) {
        void showAlert("Ask a side question", "Type the question after /side, then send it.");
        return;
      }
    }
    if (
      threadCommand &&
      local.offersFreshSession &&
      sending.length === 0 &&
      records.length === 0 &&
      isClearComposerCommand(text)
    ) {
      setFreshSessionPending(composerKey, true);
      clearDraft();
      return;
    }
    const feedbackCommand =
      threadCommand && local.codexFeedback && sending.length === 0
        ? parseCodexFeedbackCommand(text)
        : null;
    if (feedbackCommand) {
      if (local.activeProviderThreadId === null) {
        void showAlert("Start a Codex thread first", "Send a message before you submit feedback.");
        return;
      }
      void sendCodexFeedback({
        threadRef: props.threadRef,
        key: composerKey,
        command: text,
        reason: feedbackCommand,
        clearDraft,
      });
      return;
    }
    let references: ReadonlyArray<ChatAttachment> = [];
    if (sending.length > 0 && props.onSend === undefined) {
      setUploading(true);
      const uploaded = await uploadAttachmentsForSend(environmentId, sending);
      setUploading(false);
      if (uploaded._tag === "Failed") {
        setError(uploaded.message);
        return;
      }
      references = uploaded.references;
    }
    const release = takeDraftAttachments(composerKey, environmentId, sending);
    const settle = (failure: string | null, restoreText = true) => {
      release();
      if (failure === null) {
        discardAttachmentFiles(sending);
        return;
      }
      setError(failure);
      if (restoreText) {
        restoreDraft(text, records);
      }
      restoreDraftAttachments(composerKey, environmentId, sending);
    };
    if (queuedEdit !== null) {
      const failure = await saveQueuedRunEdit(props.threadRef, text, references);
      if (failure === null) clearDraft();
      settle(failure, false);
      return;
    }
    clearDraft();
    editor.current?.blur();
    const context: OrchestrationMessageContext | undefined =
      records.length > 0 ? { version: 1, records } : undefined;
    if (sideChat) {
      const started = await startSideChat({
        source: props.threadRef,
        prompt: restoreAttachmentOnlyBootstrapPrompt(sideChat.prompt, references.length > 0),
        attachments: references,
        context,
        modelSelection: picks.selection,
        runtimeMode: picks.runtimeMode,
      });
      if (started._tag === "Failed") {
        settle(started.message ?? "Could not start a side chat.");
        return;
      }
      settle(null);
      navigation.push("Thread", {
        ...started.ref,
        title: m(msg("Side chat")),
        subtitle: "",
      });
      return;
    }
    if (props.onSend) {
      // Held until it answers, so an upload already running finishes for its send.
      const failure = await props.onSend(text, sending, context);
      if (failure === null) release();
      else settle(failure);
      return;
    }
    if (approvals.length > 0) {
      const declined = await declineForSend(props.threadRef, approvals, text);
      // Feedback answered the request with the text alone, so the attachments stay for later.
      if (declined === "responded") {
        release();
        restoreDraftAttachments(composerKey, environmentId, sending);
        return;
      }
      if (!declined) {
        release();
        restoreDraft(text, records);
        restoreDraftAttachments(composerKey, environmentId, sending);
        return;
      }
    }
    // Review comments ride on a send to the thread, after its text, like apps/mobile's draft chips.
    const reviewComments = takeReviewComments(props.threadRef, text);
    const mergedRecords = [...records, ...(reviewComments.context?.records ?? [])];
    // A redirect belongs to the approval it answers; the armed session waits for the next message.
    const freshContext = freshSession && local.offersFreshSession && approvals.length === 0;
    // A fresh session drops what a compaction would summarize; a picked follow-up mode sends as is.
    const compactFirst =
      !freshContext &&
      approvals.length === 0 &&
      followUp === undefined &&
      compaction.compactsOnSend(reviewComments.text);
    const result = await sendMessage({
      ...props.threadRef,
      text: reviewComments.text,
      attachments: references,
      ...(mergedRecords.length > 0 ? { context: { version: 1, records: mergedRecords } } : {}),
      ...(approvals.length > 0 ? { followUp: "steer" as const } : followUp ? { followUp } : {}),
      ...(controls ? { canSteer: controls.canSteer } : {}),
      ...(freshContext ? { freshContext: true } : {}),
      ...(compactFirst ? { compactFirst: true } : {}),
    });
    const failure =
      result === null
        ? "This thread is still loading."
        : result._tag === "Failure"
          ? failureText(result.cause)
          : null;
    if (failure !== null) reviewComments.restore();
    else {
      if (freshContext) setFreshSessionPending(composerKey, false);
      setKeepFullHistory(composerKey, false);
      const shell = appAtomRegistry.get(environmentThreadShells.threadShellAtom(props.threadRef));
      const project = shell
        ? appAtomRegistry
            .get(environmentProjects.projectsAtom)
            .find(
              (entry) =>
                entry.environmentId === props.threadRef.environmentId &&
                entry.id === shell.projectId,
            )
        : undefined;
      armLiveActivityForLocalWork({
        environmentId: props.threadRef.environmentId,
        threadTitle: shell?.title || reviewComments.text.split("\n")[0]?.slice(0, 60) || "",
        projectTitle: project?.title ?? "",
      });
    }
    settle(failure);
  };

  const sendTranscript = useRef<
    ((key: string, followUp?: ActiveTurnComposerAction) => void) | null
  >(null);
  // A host transcription can finish after the originating composer closes or changes threads.
  useLayoutEffect(() => {
    sendTranscript.current = (key, followUp) => {
      if (composerKey === key && navigation.isFocused()) void send(followUp, true);
    };
    return () => {
      sendTranscript.current = null;
    };
  });

  const resume = async () => {
    if (resuming || props.run === undefined) return;
    setResuming(true);
    await props.run.onResume();
    setResuming(false);
  };

  const placeholder = redirectsApproval
    ? props.run?.approvals[0]?.supportsFeedback
      ? m(msg("Send feedback to decline this request"))
      : m(msg("Send a message to decline and redirect the agent"))
    : (props.placeholder ?? m(msg("Ask anything")));
  const message = dictation.state.error ?? error ?? attachmentBlock;
  const compatibility = local.provider?.compatibilityAdvisory;
  const advisory =
    compatibility?.message &&
    (compatibility.status === "unsupported" || compatibility.status === "broken")
      ? { message: compatibility.message, broken: compatibility.status === "broken" }
      : null;
  const editable = !uploading && !savingEdit;
  // Reserve the toolbar targets before deciding whether the editor can share their row.
  const rowWidth = sides.contentWidth - 24 - 2 * rowPadding;
  const inlineMinimum = BUTTON * 4 + minMeasurableWidth + (usesLargeControls ? 20 : 12);
  const inlineAttachment =
    attachments.length === 1 && rowWidth >= inlineMinimum + 2 * BUTTON + 8
      ? attachments[0]
      : undefined;
  const expanded =
    !capturing &&
    !transcribing &&
    (showTools ||
      (attachments.length > 0 && !inlineAttachment) ||
      keptAttachments.length > 0 ||
      (textSize.expanded && draft !== "") ||
      (!focused && android) ||
      rowWidth < inlineMinimum);
  const maxEditorHeight = focused ? 3 * lineHeight + 2 * textInset : MAX_INPUT_HEIGHT;
  const editorInset = android ? 22 : EXPANDED_TEXT_INSET;
  const editorHeight = Math.min(maxEditorHeight, Math.max(BUTTON, textSize.height + 2 * textInset));
  const editorScrolls = textSize.height + 2 * textInset > maxEditorHeight;

  // apps/mobile's onPasteText: a paste too long for the draft becomes a text attachment.
  const pasteText = async (text: string, state: ComposerEditorState) => {
    if (!editable) return;
    const range = { start: state.selectionStart, end: state.selectionEnd };
    const insert = () => {
      const insertion = replaceTextSelection({ value: state.text, selection: range, text });
      replaceDraft(insertion.value, insertion.cursor);
    };
    const wouldExceedInputLimit = wouldTextPasteExceedLimit({
      valueLength: state.text.length,
      selection: range,
      textLength: text.length,
      maxLength: PROVIDER_SEND_TURN_MAX_INPUT_CHARS,
    });
    if (pastedTextDisposition({ text, canAttach: true, wouldExceedInputLimit }) === "inline") {
      insert();
      return;
    }
    if (await addPastedTextAttachment({ key: composerKey, environmentId, text })) return;
    if (!wouldExceedInputLimit) insert();
    else {
      void showAlert(
        "Pasted text is too large for this message",
        "Remove some text or an attachment, then paste again.",
      );
    }
  };

  const insertCitation = (citation: AssistantCitation) => {
    const current = draftRef.current;
    const range = selection.current ?? { start: current.length, end: current.length };
    const prefix = range.start > 0 && !/\s/.test(current[range.start - 1]!) ? " " : "";
    const inserted = `${prefix}${serializeAssistantCitation(citation)} `;
    const next = current.slice(0, range.start) + inserted + current.slice(range.end);
    if (!assistantCitationDraftWithinLimit(next)) {
      void showAlert(
        m(msg("Could not add quote")),
        m(
          msg(
            "This quote would make the message too long to send. Shorten the draft or select less text.",
          ),
        ),
      );
      return;
    }
    replaceDraft(next, range.start + inserted.length);
    editor.current?.focus();
  };
  const latestInsertCitation = useRef(insertCitation);
  useLayoutEffect(() => {
    latestInsertCitation.current = insertCitation;
  });

  // A citation chip opens AssistantCitationSheet; file/thread chips open their target.
  const openChip = (source: string, start: number, end: number) => {
    const cited = collectAssistantCitations(source)[0];
    if (cited !== undefined) {
      const citation = cited.citation;
      openAssistantCitationSheet({
        citation,
        onRemove: () => {
          const current = draftRef.current;
          const after = current[end] === " " ? end + 1 : end;
          const next = current.slice(0, start) + current.slice(after);
          replaceDraft(next, start);
        },
        onCommentChange: (comment) => {
          const current = draftRef.current;
          const updated = serializeAssistantCitation(
            withAssistantCitationComment(citation, comment),
          );
          const next = current.slice(0, start) + updated + current.slice(end);
          if (!assistantCitationDraftWithinLimit(next)) return;
          replaceDraft(next, start + updated.length);
        },
        canChangeComment: (comment) => {
          const current = draftRef.current;
          const updated = serializeAssistantCitation(
            withAssistantCitationComment(citation, comment),
          );
          return assistantCitationDraftWithinLimit(
            current.slice(0, start) + updated + current.slice(end),
          );
        },
        onOpenThread: (target) => {
          if (
            target.environmentId === props.threadRef.environmentId &&
            target.threadId === props.threadRef.threadId
          ) {
            return;
          }
          navigation.push("Thread", {
            environmentId: target.environmentId,
            threadId: target.threadId,
            title: "",
            subtitle: "",
          });
        },
      });
      return;
    }
    const reference = collectComposerContextReferences(source)[0];
    const found = reference
      ? readComposerDraft(composerKey).records.find(
          (entry) => entry.contextId === reference.contextId,
        )
      : undefined;
    const record = found === undefined || "payload" in found ? undefined : found;
    if (record?.kind === "thread") {
      navigation.push("Thread", {
        environmentId: record.environmentId,
        threadId: record.threadId,
        title: record.title,
        subtitle: "",
      });
      return;
    }
    const token = reference ? undefined : collectComposerInlineTokens(`${source} `)[0];
    const path =
      record?.kind === "mention" ? record.path : token?.type === "mention" ? token.value : null;
    if (path !== null && props.run !== undefined) {
      navigation.push("ThreadFile", { ...props.threadRef, path });
    }
  };

  const attachButton = (
    <AttachButton
      size={BUTTON}
      enabled={editable && !transcribing}
      supportsFiles={hasServerConfig}
      onPick={(source) => void pickDraftAttachments({ key: composerKey, environmentId, source })}
    />
  );
  const compactControl =
    compaction.tokens === null ? null : (
      <CompactBeforeSendControl
        composerKey={composerKey}
        tokens={compaction.tokens}
        keepFullHistory={compaction.keepFullHistory}
        enabled={canOperate}
      />
    );
  const toolToggle = (
    <RoundButton
      icon={showTools ? "xmark" : "slider.horizontal.3"}
      label={showTools ? m(msg("Close")) : m(msg("More actions"))}
      onPress={() => setToolsFor(showTools ? null : composerKey)}
      filled={false}
    />
  );
  const microphone = dictation.isAvailable ? (
    <RoundButton
      icon="mic"
      label={m(msg("Start dictation"))}
      onPress={dictation.start}
      filled={false}
      enabled={editable}
      large={usesLargeControls}
    />
  ) : android ? (
    <RoundButton
      icon="mic"
      label={m(msg("Voice"))}
      filled={false}
      enabled={editable && !dictation.busyElsewhere}
      onPress={() => openAppLink({ kind: "settings", screen: { name: "Voice" } })}
    />
  ) : null;
  const attachInline =
    !showTools &&
    rowWidth >= (expanded ? BUTTON * 5 + 16 : inlineMinimum + BUTTON + 4) &&
    !inlineAttachment;
  const micInline = expanded && !showTools && rowWidth >= 6 * BUTTON + 20;
  const trailingControls = (
    <>
      <ModelChip
        threadRef={props.threadRef}
        picks={picks}
        compact={!expanded || (!showTools && rowWidth < 7 * BUTTON)}
      />
      <RuntimeModeButton
        threadRef={props.threadRef}
        picks={picks}
        enabled={canOperate && connected && editable && picks.current !== null}
      />
      {expanded ? <View layout={{ flex: 1 }} /> : null}
      {micInline ? microphone : null}
      {showStop ? (
        <RoundButton
          label={m(msg("Stop"))}
          icon="stop.fill"
          onPress={() => props.run?.onStop()}
          filled
          large={usesLargeControls}
          tone="danger"
        />
      ) : showResume ? (
        <RoundButton
          icon="play"
          label={m(msg("Resume"))}
          onPress={() => void resume()}
          filled
          large={usesLargeControls}
          enabled={!resuming}
        />
      ) : (
        <SendButton
          presentation={presentation}
          large={usesLargeControls}
          enabled={canSend}
          onSend={(followUp) => void send(followUp)}
        />
      )}
    </>
  );
  return (
    <View
      ref={(view) => {
        if (view === null) return;
        draftLoaders.set(composerKey, (text) => latestReplaceDraft.current(text));
        citationInserters.set(composerKey, (citation) => latestInsertCitation.current(citation));
        return () => {
          draftLoaders.delete(composerKey);
          citationInserters.delete(composerKey);
        };
      }}
      layout={{
        position: "absolute",
        left: sides.left + 12,
        right: sides.right + 12,
        bottom: composerBottom,
        gap: 6,
      }}
    >
      <ComposerCommandMenu
        threadRef={props.threadRef}
        draftKey={composerKey}
        trigger={capturing || transcribing || !editable ? null : trigger}
        hasThread={props.run !== undefined}
        onEdit={menuEdit}
      />
      {props.accessory}
      {queuedEdit === null ? null : (
        <View
          layout={{
            flexDirection: "row",
            alignItems: "center",
            gap: 8,
            paddingLeft: 16,
            paddingRight: 8,
          }}
        >
          <Icon name="pencil" size={12} color={theme.muted} />
          <Text
            fontSize={12}
            color={theme.muted}
            numberOfLines={1}
            iosRenderer="core-text"
            layout={{ flex: 1 }}
          >
            {m(msg("Editing queued message"))}
          </Text>
          <Pressable
            onPress={() => {
              if (savingEdit) return;
              endQueuedRunEdit(props.threadRef);
              replaceDraft("");
              clearDraftAttachments(composerKey, environmentId);
            }}
            layout={{
              minHeight: BUTTON,
              justifyContent: "center",
              paddingLeft: 8,
              paddingRight: 8,
            }}
          >
            <Text
              fontSize={15}
              fontWeight="medium"
              color={savingEdit ? theme.muted : theme.primaryText}
            >
              {m(msg("Cancel"))}
            </Text>
          </Pressable>
        </View>
      )}
      {advisory ? (
        <Text
          fontSize={12}
          color={advisory.broken ? theme.danger : theme.foreground}
          layout={{ paddingLeft: 16, paddingRight: 16 }}
        >
          {advisory.message}
        </Text>
      ) : null}
      {modelUnavailable ? (
        <Pressable
          onPress={() => openModelPicker(props.threadRef)}
          layout={{
            minHeight: BUTTON,
            justifyContent: "center",
            paddingLeft: 16,
            paddingRight: 16,
          }}
        >
          <Text fontSize={13} fontWeight="medium" color={theme.primaryText}>
            {m(msg("Model unavailable. Open model settings."))}
          </Text>
        </Pressable>
      ) : null}
      {freshSession && local.offersFreshSession && queuedEdit === null && !redirectsApproval ? (
        <ComposerNotice
          icon="arrow.clockwise"
          text={m(
            msg(
              "Your next message starts a fresh session. The agent won't see earlier messages in this thread.",
            ),
          )}
          onDismiss={() => setFreshSessionPending(composerKey, false)}
        />
      ) : null}
      {usageOpenedAt === null ? null : (
        <ComposerUsageLimits
          threadRef={props.threadRef}
          openedAt={usageOpenedAt}
          maxHeight={280}
          onClose={() => setUsageOpenedAt(null)}
        />
      )}
      <ComposerFeedback composerKey={composerKey} />
      {message === null ? null : (
        <Text fontSize={13} color={theme.danger} layout={{ paddingLeft: 16, paddingRight: 16 }}>
          {message}
        </Text>
      )}
      {/* apps/mobile's surface: untinted glass on iOS; elevated card surface + border on Android. */}
      <View
        style={{
          cornerRadius: pillRadius,
          ...(Platform.OS === "android"
            ? {
                background: theme.composerSurface,
                borderWidth: 1,
                borderColor: theme.composerBorder,
              }
            : {
                boxShadow: [
                  { offsetX: 0, offsetY: 6, blurRadius: 28, color: theme.composerShadow },
                ],
              }),
        }}
      >
        <View style={{ cornerRadius: pillRadius }} layout={{ overflow: "hidden" }}>
          {/* Glass behind the row, 1 pt past the clip, which trims UIKit's edge highlight the
              way apps/mobile's clipped GlassSurface does. */}
          {Platform.OS === "android" ? null : (
            <LiquidGlassView
              interactive={false}
              isUserInteractionEnabled={false}
              layout={{ position: "absolute", top: -1, left: -1, right: -1, bottom: -1 }}
            />
          )}
          {/* One-line drafts carry their attachments in the bar, like apps/mobile. */}
          {!(android && (capturing || transcribing)) &&
          ((expanded && attachments.length > 0) || keptAttachments.length > 0) ? (
            <View layout={{ paddingLeft: 14, paddingRight: 14, paddingTop: 12, paddingBottom: 2 }}>
              <AttachmentStrip
                environmentId={environmentId}
                attachments={attachments}
                queued={keptAttachments}
                enabled={editable}
                onRemove={(id) => removeDraftAttachment(composerKey, environmentId, id)}
                onRemoveQueued={(id) => removeQueuedRunEditAttachment(props.threadRef, id)}
                onPreview={(id) => {
                  if (editable) previewDraftAttachments(attachments, id);
                }}
                onPreviewQueued={(attachment) => {
                  if (editable) openAttachment(navigation, props.threadRef, attachment);
                }}
              />
            </View>
          ) : null}
          <View
            layout={{
              minHeight,
              paddingLeft: capturing ? 16 : rowPadding,
              paddingRight: rowPadding,
              paddingTop: rowPaddingVertical,
              paddingBottom: rowPaddingVertical,
            }}
          >
            <View layout={{ flexDirection: "row", alignItems: "flex-end", gap: 2 }}>
              {android && transcribing ? (
                <Text
                  fontSize={15}
                  color={theme.secondary}
                  layout={{ flex: 1, paddingLeft: 16, alignSelf: "center" }}
                >
                  {m(msg("Transcribing"))}
                </Text>
              ) : capturing ? (
                <View
                  layout={{
                    flex: 1,
                    height: BUTTON,
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 10,
                  }}
                >
                  <View
                    layout={{ width: 8, height: 8 }}
                    style={{ background: theme.danger, cornerRadius: 4 }}
                  />
                  <Text fontSize={15} color={theme.foreground} layout={{ minWidth: 34 }}>
                    {formatElapsed(dictation.elapsedSeconds)}
                  </Text>
                  <Waveform levels={dictation.levels} />
                </View>
              ) : (
                <>
                  {expanded || transcribing ? null : toolToggle}
                  {!expanded && !transcribing && attachInline ? attachButton : null}
                  <ComposerEditor
                    placeholder={transcribing ? m(msg("Transcribing")) : placeholder}
                    textColor={theme.foreground}
                    placeholderColor={theme.secondary}
                    fontSize={fontSize}
                    font={uiFonts.regular}
                    lineHeight={lineHeight}
                    contentInsetVertical={textInset}
                    editable={editable}
                    scrollEnabled={editorScrolls}
                    enterBehavior={composerEnterBehavior}
                    submitTitle={presentation.label}
                    alternateSubmitTitle={
                      presentation.alternate === null
                        ? presentation.label
                        : m(FOLLOW_UP_ACTION_LABEL[presentation.alternate])
                    }
                    textPasteThresholdBytes={PASTED_TEXT_ATTACHMENT_THRESHOLD_BYTES}
                    maxInputChars={PROVIDER_SEND_TURN_MAX_INPUT_CHARS}
                    onFocusChange={(value) => {
                      setFocused(value);
                      props.onFocusChange?.(value);
                    }}
                    onAttach={(handle) => {
                      editor.current = handle;
                      const text = draftRef.current;
                      const caret = selection.current?.end ?? text.length;
                      handle.setDocument(
                        { text, selectionStart: caret, selectionEnd: caret },
                        chipsFor(text),
                      );
                      return () => {
                        if (editor.current === handle) editor.current = null;
                        // A removed editor (dictation takes its place) reports no blur of its own.
                        setFocused(false);
                        props.onFocusChange?.(false);
                      };
                    }}
                    onChange={(state) => {
                      draftRef.current = state.text;
                      setDraft(state.text);
                      setComposerDraftText(composerKey, state.text);
                      track(state.text, { start: state.selectionStart, end: state.selectionEnd });
                      editor.current?.setChips(state.text, chipsFor(state.text));
                    }}
                    onSelectionChange={(state) =>
                      track(state.text, { start: state.selectionStart, end: state.selectionEnd })
                    }
                    onSubmit={(alternate) =>
                      void send(
                        alternate && presentation.alternate !== null
                          ? presentation.alternate
                          : undefined,
                      )
                    }
                    onPasteImages={(fileURLs) => {
                      if (editable)
                        void addPastedImages({ key: composerKey, environmentId, fileURLs });
                    }}
                    onPasteText={(text, state) => void pasteText(text, state)}
                    onChipPress={openChip}
                    onContentSizeChange={(width, height, viewWidth) =>
                      setTextSize((size) =>
                        nextComposerTextSize(size, { width, height, viewWidth }, draftRef.current, {
                          lineHeight,
                          minMeasurableWidth,
                        }),
                      )
                    }
                    layout={{
                      flex: 1,
                      minWidth: expanded ? 0 : minMeasurableWidth,
                      height: editorHeight,
                      marginLeft: expanded ? editorInset - rowPadding : 2,
                      marginRight: expanded ? editorInset - rowPadding : 0,
                    }}
                  />
                </>
              )}
              {capturing || transcribing ? (
                <>
                  <RoundButton
                    label={m(msg("Cancel"))}
                    icon="xmark"
                    onPress={dictation.cancel}
                    filled={false}
                  />
                  <RoundButton
                    icon="checkmark"
                    label={m(msg("Done"))}
                    onPress={dictation.stop}
                    filled={!android}
                    enabled={phase === "recording"}
                  />
                  {android && phase === "recording" ? (
                    <SendButton
                      presentation={presentation}
                      enabled={sendAllowed}
                      onSend={(followUp) =>
                        dictation.stop(() => sendTranscript.current?.(composerKey, followUp))
                      }
                    />
                  ) : null}
                </>
              ) : expanded ? null : (
                <>
                  {inlineAttachment ? (
                    <CompactAttachment
                      attachment={inlineAttachment}
                      environmentId={environmentId}
                      {...(editable
                        ? {
                            onRemove: () =>
                              removeDraftAttachment(
                                composerKey,
                                environmentId,
                                inlineAttachment.id,
                              ),
                          }
                        : {})}
                      onPreview={() => {
                        if (editable) previewDraftAttachments(attachments, inlineAttachment.id);
                      }}
                    />
                  ) : null}
                  {trailingControls}
                </>
              )}
            </View>
            {expanded && showTools ? (
              <View layout={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                {attachButton}
                {microphone}
                {local.offersUsageLimits ? (
                  <RoundButton
                    label={m(msg("Usage limits"))}
                    icon="chart.bar.xaxis"
                    filled={false}
                    onPress={() => {
                      setToolsFor(null);
                      setUsageOpenedAt(Date.now());
                    }}
                  />
                ) : null}
                {compactControl}
              </View>
            ) : null}
            {expanded ? (
              <View layout={{ flexDirection: "row", alignItems: "center", gap: 2 }}>
                {toolToggle}
                {attachInline ? attachButton : null}
                {trailingControls}
              </View>
            ) : null}
          </View>
        </View>
      </View>
      {operateDenied ? (
        <Text fontSize={12} color={theme.muted} layout={{ paddingLeft: 16, paddingRight: 16 }}>
          {m(msg("This connection cannot control this task. You can still edit your draft."))}
        </Text>
      ) : null}
    </View>
  );
}
