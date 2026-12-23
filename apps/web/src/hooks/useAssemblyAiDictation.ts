import {
  assemblyAiDictationBlocksSubmission,
  type AssemblyAiDictationState,
} from "@t3tools/client-runtime/assembly-ai";
import { msg } from "gt-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

import type { ComposerThreadTarget } from "../composerDraftStore";
import { m } from "../betterT3/messages";
import { startAssemblyAiStreamingTranscription } from "../lib/assemblyAiStreamingTranscription";
import {
  attachComposerDictationSurface,
  cancelComposerDictation,
  composerDictationKey,
  detachComposerDictationSurface,
  EMPTY_AUDIO_WAVEFORM,
  restoreComposerDictationOriginal,
  sendComposerDictationWhenDone,
  startComposerDictation,
  stopComposerDictation,
  useComposerDictationStore,
  type ComposerDictationServices,
  type ComposerDictationSurface,
} from "../lib/composerDictation";
import { useStableCallback } from "./useStableCallback";

export type { AssemblyAiDictationState } from "@t3tools/client-runtime/assembly-ai";

export function shouldCancelAssemblyAiDictation(
  configured: boolean,
  state: AssemblyAiDictationState,
): boolean {
  return !configured && state !== "idle";
}

/** Shows and controls the dictation of the draft on screen. Leaving the chat does not end it. */
export function useAssemblyAiDictation(
  input: {
    readonly configured: boolean;
    readonly target: ComposerThreadTarget;
    readonly draftText: string;
  } & ComposerDictationSurface &
    Omit<ComposerDictationServices, "startTransport"> &
    Partial<Pick<ComposerDictationServices, "startTransport">>,
) {
  const { configured, target } = input;
  const key = composerDictationKey(target);
  const view = useComposerDictationStore((store) => store.views[key]);
  const state = view?.state ?? "idle";
  const readState = () => useComposerDictationStore.getState().views[key]?.state ?? "idle";

  const readCursor = useStableCallback(input.readCursor);
  const showsDraft = useStableCallback(input.showsDraft);
  const applyText = useStableCallback(input.applyText);
  const submit = useStableCallback(input.submit);
  const [surface] = useState<ComposerDictationSurface>(() => ({
    readCursor,
    showsDraft,
    applyText,
    submit,
  }));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the surface's callbacks already belong to the next chat here, so the module-level dictation must stop using it within this commit
  useLayoutEffect(() => () => detachComposerDictationSurface(key, surface), [key, surface]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- connects the module-level dictation to this composer, after the passive effects that load the draft into its editor refs
  useEffect(() => attachComposerDictationSurface(key, surface), [key, surface]);

  const start = useStableCallback(async () => {
    if (!configured) {
      input.onNotice({
        title: m(msg("Voice input is not configured")),
        error: new Error(m(msg("Add an AssemblyAI API key in Settings → Better T3 → Voice."))),
      });
      return;
    }
    await startComposerDictation(target, {
      startTransport: input.startTransport ?? startAssemblyAiStreamingTranscription,
      createToken: input.createToken,
      serverTransport: input.serverTransport,
      transformTranscript: input.transformTranscript,
      onNotice: input.onNotice,
      chat: input.chat,
    });
  });
  const stop = useStableCallback(() => stopComposerDictation(key));
  const cancel = useStableCallback(() => cancelComposerDictation(key));
  const sendWhenDone = useStableCallback((alternateModifier: boolean) =>
    sendComposerDictationWhenDone(key, alternateModifier),
  );
  const restoreOriginal = useStableCallback(() => restoreComposerDictationOriginal(key));

  const previousRef = useRef({ key, configured });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- stop the microphone and streaming session when voice credentials are removed
  useEffect(() => {
    const previous = previousRef.current;
    previousRef.current = { key, configured };
    // Returning to a chat can report "not configured" until its environment has loaded.
    if (previous.key !== key || !previous.configured) return;
    if (
      shouldCancelAssemblyAiDictation(
        configured,
        useComposerDictationStore.getState().views[key]?.state ?? "idle",
      )
    )
      cancelComposerDictation(key);
  }, [configured, key]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- own the Escape listener while a microphone or transcript-processing session is active
  useEffect(() => {
    if (state === "idle") return;
    const cancelOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      cancel();
    };
    window.addEventListener("keydown", cancelOnEscape);
    return () => window.removeEventListener("keydown", cancelOnEscape);
  }, [cancel, state]);

  return {
    state,
    active: assemblyAiDictationBlocksSubmission(state),
    isActive: () => assemblyAiDictationBlocksSubmission(readState()),
    audioWaveform: view?.audioWaveform ?? EMPTY_AUDIO_WAVEFORM,
    sendQueued: view?.sendQueued ?? false,
    start,
    stop,
    cancel,
    sendWhenDone,
    canRestoreOriginal:
      view?.restorable != null && input.draftText === view.restorable.processedText,
    restoreOriginal,
  } as const;
}
