import { useFocusEffect } from "@react-navigation/native";
import { useCallback, useEffect, useRef } from "react";
import {
  voiceInputBlocksSubmission,
  type VoiceInputState,
} from "@t3tools/client-runtime/voice-input";

import { extractVoiceFileContext } from "@t3tools/shared/voiceFileContext";
import type { ComposerEditorSelection } from "../../components/ComposerEditor";
import { useGlobalVoiceInput } from "./VoiceInputProvider";
import { createVoiceInputTarget, type VoiceInputCaptureFactory } from "./voiceInputSession";

const IDLE_STATE: VoiceInputState = { phase: "idle", error: null, errorAction: null };

export function useVoiceInputController(input: {
  readonly ownerKey: string | null;
  readonly label: string;
  readonly captureFactory?: VoiceInputCaptureFactory;
  readonly readDraftMessage: () => string | null;
  readonly selection: ComposerEditorSelection;
  readonly disabled?: boolean;
  readonly hidden?: boolean;
  readonly onChangeDraftMessage: (value: string) => void;
  readonly captureOriginalDraftCommit?: () => (value: string) => void;
  readonly onChangeSelection: (selection: ComposerEditorSelection) => void;
}) {
  const global = useGlobalVoiceInput();
  const { session } = global;
  const latestInput = useRef(input);
  // oxlint-disable-next-line react/refs -- Transcription finishes asynchronously and must reach the composer's current selection setter, not the one captured at start.
  latestInput.current = input;
  const mounted = useRef(true);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tracks mount so async transcription results skip a composer that has unmounted
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useFocusEffect(
    useCallback(() => {
      const ownerKey = input.ownerKey;
      if (!ownerKey || input.hidden) return;
      session.setOwnerFocused(ownerKey, true);
      return () => session.setOwnerFocused(ownerKey, false);
    }, [input.hidden, input.ownerKey, session]),
  );

  const start = useCallback(() => {
    const captured = latestInput.current;
    if (!captured.ownerKey || captured.disabled) return;
    const updateSelection = (text: string, selection: ComposerEditorSelection) => {
      if (mounted.current && latestInput.current.ownerKey === captured.ownerKey) {
        latestInput.current.onChangeSelection({
          start: extractVoiceFileContext(text.slice(0, selection.start)).text.length,
          end: extractVoiceFileContext(text.slice(0, selection.end)).text.length,
        });
      }
    };
    const restoreDraft = captured.captureOriginalDraftCommit?.();
    void session.start({
      ...createVoiceInputTarget(
        captured.ownerKey,
        captured.readDraftMessage,
        (text, selection) => {
          captured.onChangeDraftMessage(text);
          updateSelection(text, selection);
        },
        captured.selection,
      ),
      ...(restoreDraft
        ? {
            commitOriginalDraft: (text: string, selection: ComposerEditorSelection) => {
              restoreDraft(text);
              updateSelection(text, selection);
            },
          }
        : {}),
      label: captured.label,
      captureFactory: captured.captureFactory,
    });
  }, [session]);
  const state = global.ownerKey === input.ownerKey ? global.state : IDLE_STATE;
  const isBusy = voiceInputBlocksSubmission(state);
  return {
    busyElsewhere: global.isBusy && global.ownerKey !== input.ownerKey,
    isAvailable:
      (global.isAvailable || input.captureFactory !== undefined) &&
      (!global.isBusy || global.ownerKey === input.ownerKey),
    canRestoreOriginal:
      state.phase === "idle" &&
      global.restorableDraft !== undefined &&
      global.restorableDraft.ownerKey === input.ownerKey &&
      global.restorableDraft.expectedText === input.readDraftMessage(),
    restoreOriginal: () => {
      if (input.ownerKey !== null) session.restoreOriginal(input.ownerKey);
    },
    partialTranscript: global.ownerKey === input.ownerKey ? global.partialTranscript : undefined,
    state,
    audioLevels: global.audioLevels,
    elapsedSeconds: global.elapsedSeconds,
    isBusy,
    freezesEditor: isBusy,
    blocksSubmission: isBusy,
    isActive: () =>
      session.ownerKey === input.ownerKey &&
      voiceInputBlocksSubmission(session.controller.currentState),
    start,
    stop: (onComplete?: () => void) => {
      if (session.ownerKey === input.ownerKey) return session.controller.stop(onComplete);
    },
    cancel: global.cancel,
  };
}
