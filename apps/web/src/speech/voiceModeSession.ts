import { Pcm16ChunkEncoder } from "@t3tools/client-runtime/assembly-ai";
import type { MessageId } from "@t3tools/contracts";
import { msg } from "gt-react";
import { useSyncExternalStore } from "react";

import { m } from "../betterT3/messages";
import {
  startAssemblyAiStreamingTranscription,
  type AssemblyAiStreamingSession,
} from "../lib/assemblyAiStreamingTranscription";
import { newMessageId } from "../lib/utils";
import { openVoiceModeCapture, VOICE_MODE_SAMPLE_RATE } from "./voiceModeCapture";
import {
  assemblyAiTurnSilence,
  INITIAL_PAUSE_DETECTOR,
  isVoiceModeStopWord,
  stepPauseDetector,
} from "./voiceModeSentences";
import type { VoiceModeTranscriber, VoiceSentence } from "./voiceModeTranscribers";

export type VoiceModePhase =
  | "off"
  | "starting"
  /** Listening, silence. */
  | "ready"
  /** Speech in progress. */
  | "hearing"
  /** Sentence finished, being transcribed or sent. */
  | "sending"
  | "muted"
  /** Its chat is not on screen. */
  | "paused"
  | "error";

export interface VoiceModeSnapshot {
  readonly phase: VoiceModePhase;
  /** `scopedThreadKey(scopeThreadRef(environmentId, threadId))` of the chat the mode belongs to; null when off. */
  readonly ownerKey: string | null;
  readonly error: string | null;
  /** Live text of the sentence in progress, "" when none. */
  readonly preview: string;
  /** The sentence handed to the chat last, for a few seconds: what was understood, before the agent answers. */
  readonly sent: string;
  /** Messages spoken in this session; the timeline hides them until the mode ends. */
  readonly spokenMessageIds: ReadonlySet<MessageId>;
}

/** What the chat's composer lends a session. Its callbacks always act on that chat. */
export interface VoiceModeTarget {
  readonly ownerKey: string;
  /** Changes when the destination, its grant or its connection changes; the session then ends. */
  readonly routeKey: string;
  readonly transcriber: VoiceModeTranscriber;
  readonly hasAudioConsent: () => boolean;
  readonly pauseMs: number;
  /** A new chat: its first message creates the thread, and the thread's composer takes over. */
  readonly startsThread: boolean;
  readonly isRunning: () => boolean;
  readonly interrupt: () => void;
  /** Resolves true once the message reached the server. */
  readonly send: (sentence: VoiceSentence, messageId: MessageId) => Promise<boolean>;
  /** Keeps a sentence that could not be sent. */
  readonly restoreDraft: (sentence: VoiceSentence) => void;
}

const EMPTY_IDS: ReadonlySet<MessageId> = new Set();
const OFF_SNAPSHOT: VoiceModeSnapshot = {
  phase: "off",
  ownerKey: null,
  error: null,
  preview: "",
  sent: "",
  spokenMessageIds: EMPTY_IDS,
};

/** Audio kept from before speech starts, so the first word is not cut off. */
const PRE_ROLL_SAMPLES = (VOICE_MODE_SAMPLE_RATE * 300) / 1_000;
const STREAM_PRE_ROLL_SAMPLES = (VOICE_MODE_SAMPLE_RATE * 500) / 1_000;
/** No single recording or connection gets near the 5-minute dictation cap. */
const MAX_SENTENCE_SAMPLES = VOICE_MODE_SAMPLE_RATE * 60;
const STREAM_ROTATE_MS = 4 * 60_000;
const STREAM_MAX_MS = 4.5 * 60_000;
const STREAM_IDLE_MS = 60_000;
/** A chat that switches routes (a draft becoming its thread) remounts its composer this fast. */
const LEAVE_GRACE_MS = 1_500;
const CONSENT_CHECK_TICKS = 20;
/** Long enough to bridge the wait for the agent's first words. */
const SENT_ECHO_MS = 8_000;

type Stream = {
  readonly abort: AbortController;
  readonly openedAt: number;
  queue: ArrayBuffer[] | null;
  send: ((chunk: ArrayBuffer) => void) | null;
  session: AssemblyAiStreamingSession | null;
  closing: boolean;
  /** Sentences finished on this connection, stripped from its running transcript for the preview. */
  sent: string;
};

let snapshot = OFF_SNAPSHOT;
const listeners = new Set<() => void>();
let level = 0;
const levelListeners = new Set<(level: number) => void>();

let target: VoiceModeTarget | null = null;
let generation = 0;
let muted = false;
let paused = false;
let starting = false;
let speaking = false;
let pending = 0;
let releaseCapture: (() => void) | null = null;
let captureAbort: AbortController | null = null;
let detector = INITIAL_PAUSE_DETECTOR;
let ticks = 0;
let preRoll: Float32Array[] = [];
let preRollSamples = 0;
let segment: Float32Array[] | null = null;
let segmentSamples = 0;
let stream: Stream | null = null;
let streamEncoder: Pcm16ChunkEncoder | null = null;
let delivery: Promise<void> = Promise.resolve();
let leaveTimer: ReturnType<typeof setTimeout> | undefined;
let sentTimer: ReturnType<typeof setTimeout> | undefined;
const targetWaiters = new Set<() => void>();
/** How long a new chat may take to show as its thread before the next sentence goes anyway. */
const THREAD_HANDOFF_MS = 5_000;

function settleTargetWaiters() {
  for (const resolve of targetWaiters) resolve();
  targetWaiters.clear();
}

/** A draft's composer would create its thread twice; the next sentence waits for the thread's. */
function waitForThreadComposer(draft: VoiceModeTarget, session: number) {
  return new Promise<void>((resolve) => {
    if (target !== draft || generation !== session) return resolve();
    const timer = setTimeout(done, THREAD_HANDOFF_MS);
    function done() {
      clearTimeout(timer);
      targetWaiters.delete(done);
      resolve();
    }
    targetWaiters.add(done);
  });
}

function publish(next: Partial<VoiceModeSnapshot>) {
  snapshot = { ...snapshot, ...next };
  for (const listener of listeners) listener();
}

function setLevel(next: number) {
  if (next === level) return;
  level = next;
  for (const listener of levelListeners) listener(next);
}

function showSent(text: string) {
  clearTimeout(sentTimer);
  if (text !== snapshot.sent) publish({ sent: text });
  if (text) sentTimer = setTimeout(() => showSent(""), SENT_ECHO_MS);
}

function livePhase(): VoiceModePhase {
  if (starting) return "starting";
  if (speaking) return "hearing";
  return pending > 0 ? "sending" : "ready";
}

function refreshPhase() {
  if (!target || snapshot.phase === "error") return;
  const phase = paused ? "paused" : muted ? "muted" : livePhase();
  if (phase !== snapshot.phase) publish({ phase });
}

/** Stopping mid-sentence still sends what was said; an error stops before it. */
function releaseListening(keepSentence = true) {
  if (keepSentence && segment && detector.speaking) cutSentence();
  captureAbort?.abort();
  captureAbort = null;
  releaseCapture?.();
  releaseCapture = null;
  starting = false;
  speaking = false;
  detector = INITIAL_PAUSE_DETECTOR;
  preRoll = [];
  preRollSamples = 0;
  segment = null;
  segmentSamples = 0;
  closeStream();
  setLevel(0);
  if (snapshot.preview) publish({ preview: "" });
}

function fail(message: string) {
  if (!target) return;
  releaseListening(false);
  // The mode is over, so its messages show again.
  clearTimeout(sentTimer);
  publish({ phase: "error", error: message, preview: "", sent: "", spokenMessageIds: EMPTY_IDS });
}

function keepPreRoll(pcm: Float32Array, limit: number) {
  preRoll.push(pcm);
  preRollSamples += pcm.length;
  while (preRoll.length > 1 && preRollSamples - preRoll[0]!.length >= limit) {
    preRollSamples -= preRoll.shift()!.length;
  }
}

function concat(chunks: ReadonlyArray<Float32Array>, length: number) {
  const audio = new Float32Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    audio.set(chunk, offset);
    offset += chunk.length;
  }
  return audio;
}

/** Sentences reach the chat in the order they were spoken, even when transcribed in parallel. */
function deliver(owner: VoiceModeTarget, session: number, result: Promise<VoiceSentence>) {
  const counted = generation === session;
  if (counted) {
    pending += 1;
    refreshPhase();
  }
  const done = () => {
    if (!counted || generation !== session) return;
    pending -= 1;
    refreshPhase();
  };
  delivery = delivery
    .then(async () => {
      const payload = await result;
      const sentence = typeof payload === "string" ? payload.trim() : payload;
      if (!sentence) return;
      if (typeof sentence !== "string" && !owner.hasAudioConsent()) return;
      // The chat's latest composer, unless the mode ended meanwhile.
      const current = generation === session && target ? target : owner;
      if (typeof sentence !== "string" && owner.routeKey !== current.routeKey) {
        owner.restoreDraft(sentence);
        return;
      }
      if (typeof sentence === "string" && isVoiceModeStopWord(sentence) && current.isRunning()) {
        current.interrupt();
        return;
      }
      const messageId = newMessageId();
      // Hidden before it can render; a sentence finished after the mode ended simply shows.
      const hidden = generation === session && snapshot.phase !== "error";
      const echo = typeof sentence === "string" ? sentence : m(msg("Voice recording"));
      if (hidden) {
        publish({ spokenMessageIds: new Set([...snapshot.spokenMessageIds, messageId]) });
        showSent(echo);
      }
      const sent = await current.send(sentence, messageId).catch(() => false);
      if (sent) {
        if (current.startsThread) await waitForThreadComposer(current, session);
        return;
      }
      if (generation === session && snapshot.sent === echo) showSent("");
      if (hidden && generation === session && snapshot.spokenMessageIds.has(messageId)) {
        const ids = new Set(snapshot.spokenMessageIds);
        ids.delete(messageId);
        publish({ spokenMessageIds: ids });
      }
      current.restoreDraft(sentence);
    })
    .catch((error: unknown) => {
      if (generation === session)
        fail(error instanceof Error ? error.message : m(msg("Voice transcription failed.")));
    })
    .finally(done);
}

function onStreamSentence(owner: VoiceModeTarget, session: number, own: Stream, text: string) {
  own.sent = own.sent ? `${own.sent} ${text}` : text;
  deliver(owner, session, Promise.resolve(text));
  if (stream === own) {
    publish({ preview: "" });
    if (Date.now() - own.openedAt >= STREAM_ROTATE_MS) closeStream();
  }
}

function openStream(transcriber: Extract<VoiceModeTranscriber, { kind: "streaming" }>) {
  const owner = target;
  if (!owner) return;
  const encoder = new Pcm16ChunkEncoder(VOICE_MODE_SAMPLE_RATE, VOICE_MODE_SAMPLE_RATE, 50);
  const own: Stream = {
    abort: new AbortController(),
    openedAt: Date.now(),
    queue: preRoll.flatMap((pcm) => encoder.push(pcm)),
    send: null,
    session: null,
    closing: false,
    sent: "",
  };
  stream = own;
  const session = generation;
  void startAssemblyAiStreamingTranscription({
    signal: own.abort.signal,
    createToken: transcriber.createToken,
    turnSilenceMs: assemblyAiTurnSilence(owner.pauseMs),
    audio: {
      sampleRate: VOICE_MODE_SAMPLE_RATE,
      subscribe: (send) => {
        for (const chunk of own.queue ?? []) send(chunk);
        own.queue = null;
        own.send = send;
        return () => {
          own.send = null;
        };
      },
    },
    onTranscript: ({ text }) => {
      if (stream !== own || generation !== session) return;
      const preview = own.sent && text.startsWith(own.sent) ? text.slice(own.sent.length) : text;
      publish({ preview: preview.trim() });
    },
    onSentence: (text) => onStreamSentence(owner, session, own, text),
    onError: (error) => {
      if (!own.closing && generation === session) fail(error.message);
    },
  }).then(
    (started) => {
      own.session = started;
      if (own.closing) void started.stop();
    },
    (error: unknown) => {
      if (!own.closing && generation === session)
        fail(error instanceof Error ? error.message : m(msg("Could not start voice input")));
    },
  );
  streamEncoder = encoder;
}

/** Finishes the connection; AssemblyAI still reports the sentence it was hearing. */
function closeStream() {
  const own = stream;
  if (!own) return;
  stream = null;
  streamEncoder = null;
  own.closing = true;
  if (own.session) void own.session.stop().catch(() => undefined);
  else own.abort.abort();
}

function onPcm(pcm: Float32Array) {
  const owner = target;
  if (!owner) return;
  if (owner.transcriber.kind === "streaming") {
    keepPreRoll(pcm, STREAM_PRE_ROLL_SAMPLES);
    if (!stream || !streamEncoder) return;
    for (const chunk of streamEncoder.push(pcm)) {
      if (stream.send) stream.send(chunk);
      else stream.queue?.push(chunk);
    }
    return;
  }
  keepPreRoll(pcm, PRE_ROLL_SAMPLES);
  if (!segment) return;
  segment.push(pcm);
  segmentSamples += pcm.length;
  if (segmentSamples >= MAX_SENTENCE_SAMPLES) {
    cutSentence();
    segment = [];
  }
}

function cutSentence() {
  const owner = target;
  if (!owner || owner.transcriber.kind !== "sentences" || !segment) return;
  const audio = concat(segment, segmentSamples);
  segment = null;
  segmentSamples = 0;
  if (!owner.hasAudioConsent()) {
    fail(m(msg("The voice destination changed, so voice mode stopped.")));
    return;
  }
  deliver(owner, generation, owner.transcriber.transcribe(audio, new AbortController().signal));
}

function onLevel(next: number) {
  const owner = target;
  if (!owner) return;
  setLevel(next);
  ticks += 1;
  if (ticks % CONSENT_CHECK_TICKS === 0 && !owner.hasAudioConsent()) {
    fail(m(msg("The voice destination changed, so voice mode stopped.")));
    return;
  }
  const step = stepPauseDetector(detector, next, owner.pauseMs);
  detector = step.state;
  const transcriber = owner.transcriber;
  if (transcriber.kind === "streaming") {
    if (step.event === "start" && !stream) openStream(transcriber);
    if (stream && !detector.speaking && detector.silentMs >= STREAM_IDLE_MS) closeStream();
    if (stream && Date.now() - stream.openedAt >= STREAM_MAX_MS) {
      closeStream();
      if (detector.speaking) openStream(transcriber);
    }
  } else if (step.event === "start") {
    segment = [...preRoll];
    segmentSamples = preRollSamples;
  } else if (step.event === "end") {
    cutSentence();
  } else if (step.event === "discard") {
    segment = null;
    segmentSamples = 0;
  }
  if (speaking !== detector.speaking) {
    speaking = detector.speaking;
    if (speaking) showSent("");
    refreshPhase();
  }
}

function listen() {
  const owner = target;
  if (!owner || releaseCapture || captureAbort) return;
  const abort = new AbortController();
  captureAbort = abort;
  starting = true;
  refreshPhase();
  const session = generation;
  openVoiceModeCapture({
    assemblyAi: owner.transcriber.kind === "streaming",
    signal: abort.signal,
    onPcm,
    onLevel: (next) => {
      if (generation === session && !abort.signal.aborted) onLevel(next);
    },
    onError: (error) => {
      if (generation === session) fail(error.message);
    },
  }).then(
    (release) => {
      if (abort.signal.aborted) {
        release();
        return;
      }
      releaseCapture = release;
      starting = false;
      refreshPhase();
    },
    (error: unknown) => {
      if (abort.signal.aborted || generation !== session) return;
      fail(error instanceof Error ? error.message : m(msg("Could not access the microphone.")));
    },
  );
}

export function getVoiceModeSnapshot(): VoiceModeSnapshot {
  return snapshot;
}

export function subscribeVoiceMode(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useVoiceModeSnapshot(): VoiceModeSnapshot {
  return useSyncExternalStore(subscribeVoiceMode, getVoiceModeSnapshot, getVoiceModeSnapshot);
}

/** Microphone level 0..1, about 20 updates per second, deliberately outside React state. */
export function getVoiceModeLevel(): number {
  return level;
}

export function subscribeVoiceModeLevel(listener: (level: number) => void): () => void {
  levelListeners.add(listener);
  return () => levelListeners.delete(listener);
}

/** Starts listening for `next`'s chat; false while the mode already runs. */
export function startVoiceMode(next: VoiceModeTarget): boolean {
  if (snapshot.phase !== "off" && snapshot.phase !== "error") return false;
  clearTimeout(leaveTimer);
  generation += 1;
  target = next;
  muted = false;
  paused = false;
  pending = 0;
  ticks = 0;
  delivery = Promise.resolve();
  snapshot = { ...OFF_SNAPSHOT, ownerKey: next.ownerKey, phase: "starting" };
  publish({});
  listen();
  return true;
}

export function stopVoiceMode(): void {
  clearTimeout(leaveTimer);
  clearTimeout(sentTimer);
  settleTargetWaiters();
  releaseListening();
  generation += 1;
  target = null;
  muted = false;
  paused = false;
  pending = 0;
  publish(OFF_SNAPSHOT);
}

/** Muting releases the microphone: nothing is heard, and the system shows it is off. */
export function setVoiceModeMuted(next: boolean): void {
  if (!target || snapshot.phase === "error" || muted === next) return;
  muted = next;
  if (next) releaseListening();
  else if (!paused) listen();
  refreshPhase();
}

/** The chat's composer is on screen with `next`; a paused session resumes. */
export function attachVoiceModeTarget(next: VoiceModeTarget): void {
  if (target?.ownerKey !== next.ownerKey) return;
  clearTimeout(leaveTimer);
  if (snapshot.phase === "error") return;
  if (next.routeKey !== target.routeKey) {
    target = next;
    fail(m(msg("The voice destination changed, so voice mode stopped.")));
    return;
  }
  target = next;
  settleTargetWaiters();
  if (!paused) return;
  paused = false;
  if (!muted) listen();
  refreshPhase();
}

/** The chat lost its destination (no grant, connection gone); the session ends with `message`. */
export function failVoiceMode(ownerKey: string, message: string): void {
  if (target?.ownerKey === ownerKey && snapshot.phase !== "error") fail(message);
}

/** The chat's composer left the screen; listening pauses unless it comes straight back. */
export function detachVoiceModeTarget(ownerKey: string): void {
  if (target?.ownerKey !== ownerKey || paused) return;
  clearTimeout(leaveTimer);
  leaveTimer = setTimeout(() => {
    if (target?.ownerKey !== ownerKey || snapshot.phase === "error") return;
    paused = true;
    releaseListening();
    refreshPhase();
  }, LEAVE_GRACE_MS);
}

const toggleHandlers: Array<() => void> = [];

/** The composer of the chat on screen answers the command palette and the shortcut. */
export function registerVoiceModeToggle(handler: () => void): () => void {
  toggleHandlers.push(handler);
  return () => {
    const index = toggleHandlers.lastIndexOf(handler);
    if (index >= 0) toggleHandlers.splice(index, 1);
  };
}

/** Command palette and shortcut: asks the mounted composer of the chat on screen to start or stop voice mode. */
export function requestVoiceModeToggle(): void {
  const handler = toggleHandlers.at(-1);
  if (handler) handler();
  else if (snapshot.phase !== "off") stopVoiceMode();
}

if (typeof window !== "undefined") window.addEventListener("pagehide", () => stopVoiceMode());
