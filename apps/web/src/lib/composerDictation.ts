import {
  renderAssemblyAiDictationDraft,
  type AssemblyAiDictationState,
} from "@t3tools/client-runtime/assembly-ai";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { SpeechStreamingTranscriptResult, VoiceFileReference } from "@t3tools/contracts";
import { msg } from "gt-react";
import { create } from "zustand";

import { type ComposerThreadTarget, useComposerDraftStore } from "../composerDraftStore";
import { m } from "../betterT3/messages";
import type {
  AssemblyAiStreamingSession,
  StartAssemblyAiStreamingTranscriptionInput,
} from "./assemblyAiStreamingTranscription";

interface DraftSnapshot {
  readonly text: string;
  readonly cursor: number;
  readonly references: ReadonlyArray<VoiceFileReference>;
}

interface ProcessedTranscript {
  readonly text: string;
  readonly references?: ReadonlyArray<VoiceFileReference>;
  readonly warning?: string;
}

type TransformTranscript = (
  transcript: string,
  processed?: ProcessedTranscript,
) => Promise<string | ProcessedTranscript>;

/** What one recording uses until it ends, bound to the chat it started in. */
export interface ComposerDictationServices {
  readonly createToken?: StartAssemblyAiStreamingTranscriptionInput["createToken"] | undefined;
  readonly serverTransport?:
    | StartAssemblyAiStreamingTranscriptionInput["serverTransport"]
    | undefined;
  readonly startTransport: (
    input: StartAssemblyAiStreamingTranscriptionInput,
  ) => Promise<AssemblyAiStreamingSession>;
  readonly transformTranscript?: TransformTranscript | undefined;
  /** The chat to open for this draft. A queued message being edited has a draft but no route. */
  readonly chat: ComposerThreadTarget;
  readonly onNotice: (notice: { readonly title: string; readonly error: Error }) => void;
}

/** The composer on screen for a draft. Without one, the text goes straight to the draft store. */
export interface ComposerDictationSurface {
  readonly readCursor: () => number;
  /** False while a pending question has the editor. */
  readonly showsDraft: () => boolean;
  readonly applyText: (text: string, cursor: number) => void;
  readonly submit: (alternateModifier: boolean) => void;
}

export interface ComposerDictationView {
  readonly target: ComposerThreadTarget;
  readonly chat: ComposerThreadTarget;
  readonly state: AssemblyAiDictationState;
  readonly audioWaveform: ReadonlyArray<number>;
  /** Send was pressed: the message goes out once its text is final. */
  readonly sendQueued: boolean;
  readonly restorable: {
    readonly original: DraftSnapshot;
    readonly processedText: string;
  } | null;
}

interface Dictation {
  readonly target: ComposerThreadTarget;
  readonly services: ComposerDictationServices;
  readonly original: DraftSnapshot;
  readonly abortController: AbortController;
  session: AssemblyAiStreamingSession | null;
  transcript: string;
  expectedText: string;
  queuedSend: { readonly alternateModifier: boolean } | null;
  sendDetached: ((alternateModifier: boolean) => void) | null;
  unsubscribeDraft: () => void;
}

const PROCESSING_TIMEOUT_MS = 65_000;
const AUDIO_WAVEFORM_SAMPLE_COUNT = 14;
export const EMPTY_AUDIO_WAVEFORM: ReadonlyArray<number> = Object.freeze(
  Array.from({ length: AUDIO_WAVEFORM_SAMPLE_COUNT }, () => 0),
);

const dictations = new Map<string, Dictation>();
const surfaces = new Map<string, ReadonlyArray<ComposerDictationSurface>>();

/** Keyed by draft, so a recording and its processing outlive the composer that started them. */
export const useComposerDictationStore = create<{
  readonly views: Readonly<Record<string, ComposerDictationView>>;
  readonly attachedKeys: ReadonlySet<string>;
}>(() => ({ views: {}, attachedKeys: new Set() }));

export function composerDictationKey(target: ComposerThreadTarget): string {
  return typeof target === "string" ? `draft:${target}` : `thread:${scopedThreadKey(target)}`;
}

export async function resolveComposerDictationTranscript(
  transcript: string,
  transformTranscript?: TransformTranscript,
  processed?: ProcessedTranscript,
): Promise<ProcessedTranscript & { readonly error: Error | null }> {
  if (!transformTranscript || transcript.length === 0) {
    return { ...(processed ?? { text: transcript }), error: null };
  }
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    const transformed = await Promise.race([
      processed ? transformTranscript(transcript, processed) : transformTranscript(transcript),
      new Promise<never>((_, reject) => {
        timeout = setTimeout(
          () => reject(new Error("Voice input processing timed out. The original was kept.")),
          PROCESSING_TIMEOUT_MS,
        );
      }),
    ]);
    return {
      ...(typeof transformed === "string" ? { text: transformed } : transformed),
      error: null,
    };
  } catch (error) {
    return {
      text: transcript,
      error: error instanceof Error ? error : new Error("Voice input processing failed."),
    };
  } finally {
    clearTimeout(timeout);
  }
}

function updateView(key: string, change: Partial<ComposerDictationView>) {
  useComposerDictationStore.setState(({ views }) => {
    const view = views[key];
    return view ? { views: { ...views, [key]: { ...view, ...change } } } : {};
  });
}

function readDraftText(target: ComposerThreadTarget) {
  return useComposerDraftStore.getState().getComposerDraft(target)?.prompt ?? "";
}

function writeDraft(target: ComposerThreadTarget, snapshot: DraftSnapshot) {
  const surface = surfaces.get(composerDictationKey(target))?.at(-1);
  if (surface?.showsDraft()) surface.applyText(snapshot.text, snapshot.cursor);
  else useComposerDraftStore.getState().setPrompt(target, snapshot.text);
  useComposerDraftStore.getState().setVoiceFileReferences(target, snapshot.references);
}

function writeTranscript(
  dictation: Dictation,
  transcript: string,
  references: ReadonlyArray<VoiceFileReference> = [],
) {
  const text = renderAssemblyAiDictationDraft(dictation.original.text, transcript);
  dictation.expectedText = text;
  writeDraft(dictation.target, {
    text,
    cursor: text.length,
    references: [...dictation.original.references, ...references],
  });
  return text;
}

function isRunning(dictation: Dictation) {
  return dictations.get(composerDictationKey(dictation.target)) === dictation;
}

function end(dictation: Dictation, restorable: ComposerDictationView["restorable"] = null) {
  const key = composerDictationKey(dictation.target);
  dictations.delete(key);
  dictation.unsubscribeDraft();
  useComposerDictationStore.setState(({ views }) => {
    const { [key]: _ended, ...rest } = views;
    return {
      views: restorable
        ? {
            ...rest,
            [key]: {
              target: dictation.target,
              chat: dictation.services.chat,
              state: "idle",
              audioWaveform: EMPTY_AUDIO_WAVEFORM,
              sendQueued: false,
              restorable,
            },
          }
        : rest,
    };
  });
}

/** Stops listening and keeps the draft as it is now. */
function abandon(dictation: Dictation) {
  end(dictation);
  dictation.abortController.abort();
  dictation.session?.cancel();
}

export async function startComposerDictation(
  target: ComposerThreadTarget,
  services: ComposerDictationServices,
) {
  const key = composerDictationKey(target);
  if (dictations.has(key)) return;
  // One microphone: a recording left running in another chat finishes there.
  for (const otherKey of dictations.keys()) void stopComposerDictation(otherKey);

  const text = readDraftText(target);
  const original: DraftSnapshot = {
    text,
    cursor: surfaces.get(key)?.at(-1)?.readCursor() ?? text.length,
    references:
      useComposerDraftStore.getState().getComposerDraft(target)?.voiceFileReferences ?? [],
  };
  const hasDraftSession = () =>
    typeof target === "string" && useComposerDraftStore.getState().getDraftSession(target) !== null;
  const startedInDraftSession = hasDraftSession();
  const dictation: Dictation = {
    target,
    services,
    original,
    abortController: new AbortController(),
    session: null,
    transcript: "",
    expectedText: text,
    queuedSend: null,
    sendDetached: null,
    unsubscribeDraft: useComposerDraftStore.subscribe(() => {
      if (
        readDraftText(target) !== dictation.expectedText ||
        (startedInDraftSession && !hasDraftSession())
      )
        abandon(dictation);
    }),
  };
  dictations.set(key, dictation);
  useComposerDictationStore.setState(({ views }) => ({
    views: {
      ...views,
      [key]: {
        target,
        chat: services.chat,
        state: "starting",
        audioWaveform: EMPTY_AUDIO_WAVEFORM,
        sendQueued: false,
        restorable: null,
      },
    },
  }));

  try {
    const session = await services.startTransport({
      signal: dictation.abortController.signal,
      ...(services.createToken ? { createToken: services.createToken } : {}),
      ...(services.serverTransport ? { serverTransport: services.serverTransport } : {}),
      onProcessing: () => {
        if (isRunning(dictation)) updateView(key, { state: "interpreting" });
      },
      onTranscript: ({ text: transcript }) => {
        if (!isRunning(dictation)) return;
        dictation.transcript = transcript;
        writeTranscript(dictation, transcript);
      },
      onAudioLevel: (level) => {
        if (!isRunning(dictation)) return;
        const nextLevel = Number.isFinite(level) ? Math.max(0, Math.min(1, level)) : 0;
        const waveform =
          useComposerDictationStore.getState().views[key]?.audioWaveform ?? EMPTY_AUDIO_WAVEFORM;
        updateView(key, { audioWaveform: [...waveform.slice(1), nextLevel] });
      },
      onError: (error) => {
        if (!isRunning(dictation)) return;
        end(dictation);
        dictation.session?.cancel();
        services.onNotice({ title: m(msg("Voice input failed")), error });
      },
    });
    if (!isRunning(dictation)) {
      session.cancel();
      return;
    }
    dictation.session = session;
    updateView(key, { state: "recording" });
  } catch (error) {
    if (!isRunning(dictation)) return;
    end(dictation);
    services.onNotice({
      title: m(msg("Could not start voice input")),
      error: error instanceof Error ? error : new Error("Voice input setup failed."),
    });
  }
}

/** Ends the recording and writes its processed text, whether or not the chat is still open. */
export async function stopComposerDictation(key: string) {
  const dictation = dictations.get(key);
  if (!dictation) return;
  if (!dictation.session) {
    abandon(dictation);
    return;
  }
  const { state } = useComposerDictationStore.getState().views[key]!;
  if (state === "stopping" || state === "interpreting") return;

  const { services } = dictation;
  updateView(key, { state: "stopping" });
  let finished: SpeechStreamingTranscriptResult | void = undefined;
  try {
    finished = await dictation.session.stop();
  } catch (error) {
    if (isRunning(dictation)) {
      services.onNotice({
        title: m(msg("Could not stop voice input cleanly")),
        error: error instanceof Error ? error : new Error("AssemblyAI streaming stop failed."),
      });
    }
  }
  if (!isRunning(dictation)) return;

  const { original, transcript } = dictation;
  const transformed = await resolveComposerDictationTranscript(
    transcript,
    services.transformTranscript,
    finished?.processed,
  );
  if (!isRunning(dictation)) return;

  const originalText = renderAssemblyAiDictationDraft(original.text, transcript);
  const processedText = writeTranscript(dictation, transformed.text, transformed.references);
  end(
    dictation,
    processedText === originalText
      ? null
      : {
          original: { ...original, text: originalText, cursor: originalText.length },
          processedText,
        },
  );
  if (transformed.error) {
    services.onNotice({ title: m(msg("Could not process voice input")), error: transformed.error });
  } else if (transformed.warning) {
    services.onNotice({ title: m(msg("Voice input")), error: new Error(transformed.warning) });
  }

  const { queuedSend, sendDetached } = dictation;
  if (!queuedSend) return;
  const surface = surfaces.get(key)?.at(-1);
  if (surface) surface.submit(queuedSend.alternateModifier);
  else sendDetached?.(queuedSend.alternateModifier);
}

/** Finishes the recording, then sends the message, even after the user left the chat. */
export function sendComposerDictationWhenDone(key: string, alternateModifier: boolean) {
  const dictation = dictations.get(key);
  if (!dictation?.session) return;
  dictation.queuedSend = { alternateModifier };
  updateView(key, { sendQueued: true });
  void stopComposerDictation(key);
}

/** Sends a queued message that becomes final while no composer shows its draft. */
export function keepDetachedComposerDictationSend(
  key: string,
  sendDetached: (alternateModifier: boolean) => void,
) {
  const dictation = dictations.get(key);
  if (dictation) dictation.sendDetached = sendDetached;
}

/** Stops listening and puts back the draft from before the recording. */
export function cancelComposerDictation(key: string) {
  const dictation = dictations.get(key);
  if (!dictation) return;
  abandon(dictation);
  writeDraft(dictation.target, dictation.original);
}

export function restoreComposerDictationOriginal(key: string) {
  const view = useComposerDictationStore.getState().views[key];
  if (!view?.restorable || readDraftText(view.target) !== view.restorable.processedText) return;
  writeDraft(view.target, view.restorable.original);
  updateView(key, { restorable: null });
}

function setSurfaces(key: string, next: ReadonlyArray<ComposerDictationSurface>) {
  if (next.length > 0) surfaces.set(key, next);
  else surfaces.delete(key);
  useComposerDictationStore.setState({ attachedKeys: new Set(surfaces.keys()) });
}

export function attachComposerDictationSurface(key: string, surface: ComposerDictationSurface) {
  setSurfaces(key, [...(surfaces.get(key) ?? []), surface]);
}

export function detachComposerDictationSurface(key: string, surface: ComposerDictationSurface) {
  setSurfaces(
    key,
    (surfaces.get(key) ?? []).filter((entry) => entry !== surface),
  );
}
