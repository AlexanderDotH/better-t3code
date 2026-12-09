import {
  VOICE_RECORDING_LIMIT_SECONDS,
  VoiceInputController,
  voiceInputBlocksSubmission,
  resolveTranscriptCommit,
  type VoiceDraftSnapshot,
  type VoiceInputControllerDependencies,
  type VoiceInputPhase,
  type VoiceInputState,
  type VoiceRecorder,
  type VoiceTranscriber,
} from "@t3tools/client-runtime/voice-input";

import { extractVoiceFileContext } from "@t3tools/shared/voiceFileContext";

import { m } from "../../i18n/messages";
import { normalizeVoiceInputDecibels, VOICE_WAVEFORM_SAMPLE_COUNT } from "./voiceInputMetering";

const VOICE_METERING_INTERVAL_MS = 80;
const IDLE_STATE: VoiceInputState = { phase: "idle", error: null, errorAction: null };
const SILENT_LEVELS: ReadonlyArray<number> = Array<number>(VOICE_WAVEFORM_SAMPLE_COUNT).fill(0);

export type VoiceInputTarget = {
  readonly ownerKey: string;
  readonly label?: string;
  readonly readDraft: () => VoiceDraftSnapshot | null;
  readonly commitDraft: VoiceInputControllerDependencies["commitDraft"];
  readonly captureFactory?: VoiceInputCaptureFactory;
  readonly commitOriginalDraft?: VoiceInputControllerDependencies["commitDraft"];
};

export type VoiceInputSnapshot = {
  readonly state: VoiceInputState;
  readonly ownerKey: string | null;
  readonly label: string | null;
  readonly elapsedSeconds: number;
  readonly partialTranscript?: string;
  readonly restorableDraft?:
    | { readonly ownerKey: string; readonly expectedText: string }
    | undefined;
  readonly focusedOwners: ReadonlySet<string>;
};

export type VoiceRecordingSample = {
  readonly durationMillis: number;
  readonly metering: number | undefined;
};

export type VoiceInputCaptureFactory = (events: {
  readonly interrupt: (error: Error) => void;
  readonly finish: () => void;
  readonly partial: (text: string) => void;
}) => {
  readonly recorder: VoiceRecorder;
  readonly transcriber: VoiceTranscriber;
  readonly sampleRecording: () => VoiceRecordingSample | null;
  readonly postProcess: NonNullable<VoiceInputControllerDependencies["postProcess"]>;
} | null;

export type VoiceInputSessionDependencies = Omit<
  VoiceInputControllerDependencies,
  "readDraft" | "commitDraft" | "onStateChange"
> & {
  /** Reads the live recorder, or null when it is not capturing. */
  readonly sampleRecording: () => VoiceRecordingSample | null;
  /** Levels change every metering tick, so they bypass React state. */
  readonly publishAudioLevels: (levels: ReadonlyArray<number>) => void;
  /** Holds the screen awake while recording; returns the release. */
  readonly keepAwake: () => () => void;
};

export function createVoiceInputTarget(
  ownerKey: string,
  readText: () => string | null,
  commitDraft: VoiceInputTarget["commitDraft"],
  selection: VoiceDraftSnapshot["selection"],
): VoiceInputTarget {
  return {
    ownerKey,
    readDraft: () => {
      const text = readText();
      return text === null ? null : { ownerKey, text, selection };
    },
    commitDraft,
  };
}

/**
 * The app's single voice input: it owns the controller, the recording-only
 * side effects (keep-awake, metering) and publishes what the UI renders.
 */
export class VoiceInputSession {
  readonly controller: VoiceInputController;
  private readonly dependencies: VoiceInputSessionDependencies;
  private target: VoiceInputTarget | null = null;
  private capture: ReturnType<VoiceInputCaptureFactory> = null;
  private startText: string | null = null;
  private rawCommit: Extract<
    ReturnType<typeof resolveTranscriptCommit>,
    { kind: "commit" }
  > | null = null;
  private restoration: {
    readonly ownerKey: string;
    readonly expectedText: string;
    readonly original: NonNullable<VoiceInputSession["rawCommit"]>;
  } | null = null;
  private snapshot: VoiceInputSnapshot = {
    state: IDLE_STATE,
    ownerKey: null,
    label: null,
    elapsedSeconds: 0,
    focusedOwners: new Set(),
  };
  private readonly listeners = new Set<() => void>();
  private audioLevels = SILENT_LEVELS;
  private releaseKeepAwake: (() => void) | null = null;
  private meteringInterval: ReturnType<typeof setInterval> | null = null;

  constructor(dependencies: VoiceInputSessionDependencies) {
    this.dependencies = dependencies;
    const recorder = () => this.capture?.recorder ?? dependencies.recorder;
    this.controller = new VoiceInputController({
      resolve: m,
      ...dependencies,
      recorder: {
        get uri() {
          return recorder().uri;
        },
        prepareToRecordAsync: (signal) => recorder().prepareToRecordAsync(signal),
        record: (options) => recorder().record(options),
        stop: () => recorder().stop(),
      },
      getTranscriber: () => {
        this.capture =
          this.target?.captureFactory?.({
            interrupt: (error) => {
              void this.controller.interruptRecording(error.message);
            },
            finish: () => {
              void this.controller.stop();
            },
            partial: (text) => {
              if (
                this.snapshot.state.phase === "recording" &&
                this.snapshot.partialTranscript !== text
              )
                this.publish({ ...this.snapshot, partialTranscript: text });
            },
          }) ?? null;
        return this.target?.captureFactory
          ? (this.capture?.transcriber ?? null)
          : dependencies.getTranscriber();
      },
      postProcess: (transcript, options) => {
        if (!this.capture) return dependencies.postProcess?.(transcript, options) ?? null;
        const cleanup = this.capture.postProcess(transcript, options);
        if (cleanup) {
          const result = resolveTranscriptCommit(
            options.draft,
            options.draft,
            transcript,
            options.locale,
          );
          this.rawCommit = result.kind === "commit" ? result : null;
        }
        return cleanup;
      },
      onStateChange: (state) => this.handleStateChange(state),
      // The target's selection is fixed at start, so a draft changed since refuses the transcript.
      readDraft: () => {
        const draft = this.target?.readDraft() ?? null;
        return draft?.text === this.startText ? draft : null;
      },
      commitDraft: (text, selection) => {
        const target = this.target;
        if (!target) return;
        target.commitDraft(text, selection);
        if (this.rawCommit && this.rawCommit.text !== text) {
          this.restoration = {
            ownerKey: target.ownerKey,
            expectedText: extractVoiceFileContext(text).text,
            original: this.rawCommit,
          };
        }
        this.rawCommit = null;
      },
    });
  }

  get ownerKey(): string | null {
    return this.target?.ownerKey ?? null;
  }

  get label(): string | null {
    return this.target?.label ?? null;
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  readonly getSnapshot = (): VoiceInputSnapshot => this.snapshot;

  setOwnerFocused(ownerKey: string, focused: boolean): void {
    if (this.snapshot.focusedOwners.has(ownerKey) === focused) return;
    const focusedOwners = new Set(this.snapshot.focusedOwners);
    if (focused) focusedOwners.add(ownerKey);
    else focusedOwners.delete(ownerKey);
    this.publish({ ...this.snapshot, focusedOwners });
  }

  cancel(ownerKey: string | null): void {
    if (ownerKey !== null && this.ownerKey === ownerKey) this.controller.cancel();
  }

  retry(): Promise<void> {
    return this.target ? this.start(this.target) : Promise.resolve();
  }

  start(target: VoiceInputTarget): Promise<void> {
    if (voiceInputBlocksSubmission(this.controller.currentState)) return Promise.resolve();
    this.rawCommit = null;
    this.restoration = null;
    this.target = target;
    this.startText = target.readDraft()?.text ?? null;
    return this.controller.start();
  }

  restoreOriginal(ownerKey: string): void {
    const target = this.target;
    const restoration = this.restoration;
    if (
      this.controller.currentState.phase !== "idle" ||
      !target ||
      !restoration ||
      target.ownerKey !== ownerKey ||
      restoration.ownerKey !== ownerKey ||
      target.readDraft()?.text !== restoration.expectedText
    )
      return;
    const commit = target.commitOriginalDraft ?? target.commitDraft;
    commit(restoration.original.text, restoration.original.selection);
    this.restoration = null;
    this.publish({ ...this.snapshot, restorableDraft: undefined });
  }

  dispose(): void {
    this.controller.dispose();
    this.rawCommit = null;
    this.restoration = null;
    this.stopRecordingActivity();
    this.listeners.clear();
  }

  private handleStateChange(state: VoiceInputState): void {
    const previousPhase = this.snapshot.state.phase;
    let elapsedSeconds = this.snapshot.elapsedSeconds;
    if (state.phase !== previousPhase) {
      if (previousPhase === "recording") this.stopRecordingActivity();
      if (capturesAudio(state.phase)) {
        if (this.audioLevels.some((level) => level !== 0)) this.setAudioLevels(SILENT_LEVELS);
        elapsedSeconds = 0;
      }
    }
    if (state.phase === "error" || state.phase === "idle") this.rawCommit = null;
    const { partialTranscript, ...snapshot } = this.snapshot;
    const restorableDraft =
      this.restoration && state.phase === "idle"
        ? { ownerKey: this.restoration.ownerKey, expectedText: this.restoration.expectedText }
        : undefined;
    this.publish({
      ...snapshot,
      ...(state.phase === "recording" && partialTranscript !== undefined
        ? { partialTranscript }
        : {}),
      state,
      ownerKey: this.ownerKey,
      label: this.label,
      elapsedSeconds,
      restorableDraft,
    });
    if (state.phase === "recording" && previousPhase !== "recording") {
      this.startRecordingActivity();
    }
  }

  private startRecordingActivity(): void {
    this.releaseKeepAwake = this.dependencies.keepAwake();
    this.sampleRecording();
    this.meteringInterval = setInterval(() => this.sampleRecording(), VOICE_METERING_INTERVAL_MS);
  }

  private stopRecordingActivity(): void {
    if (this.meteringInterval !== null) clearInterval(this.meteringInterval);
    this.meteringInterval = null;
    this.releaseKeepAwake?.();
    this.releaseKeepAwake = null;
  }

  private sampleRecording(): void {
    if (this.controller.currentState.phase !== "recording") return;
    const sample = this.capture
      ? this.capture.sampleRecording()
      : this.dependencies.sampleRecording();
    if (!sample) return;

    const level = normalizeVoiceInputDecibels(sample.metering);
    if (level !== 0 || this.audioLevels.some((sample) => sample !== 0)) {
      this.setAudioLevels([...this.audioLevels.slice(1), level]);
    }

    const elapsedSeconds = Math.min(
      VOICE_RECORDING_LIMIT_SECONDS,
      Math.max(0, Math.floor(sample.durationMillis / 1_000)),
    );
    if (elapsedSeconds !== this.snapshot.elapsedSeconds) {
      this.publish({ ...this.snapshot, elapsedSeconds });
    }
  }

  private setAudioLevels(levels: ReadonlyArray<number>): void {
    this.audioLevels = levels;
    this.dependencies.publishAudioLevels(levels);
  }

  private publish(snapshot: VoiceInputSnapshot): void {
    this.snapshot = snapshot;
    for (const listener of this.listeners) listener();
  }
}

function capturesAudio(phase: VoiceInputPhase): boolean {
  return phase === "preparing" || phase === "recording";
}
