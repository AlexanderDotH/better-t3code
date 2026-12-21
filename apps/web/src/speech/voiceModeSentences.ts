/** The worklet publishes a microphone level every 50 ms. */
const VOICE_LEVEL_TICK_MS = 50;
/** Hysteresis: speech starts above the upper level and only counts as silence below the lower. */
const SPEECH_START_LEVEL = 0.06;
const SPEECH_CONTINUE_LEVEL = 0.035;
const SPEECH_START_MS = 100;
/** Shorter bursts (a cough, a click) end without a sentence. */
const MIN_SPEECH_MS = 250;

export type PauseDetectorState = {
  readonly speaking: boolean;
  /** Consecutive loud time before speech counts as started. */
  readonly loudMs: number;
  readonly silentMs: number;
  readonly speechMs: number;
};

export type PauseDetectorEvent = "start" | "end" | "discard" | null;

export const INITIAL_PAUSE_DETECTOR: PauseDetectorState = {
  speaking: false,
  loudMs: 0,
  silentMs: 0,
  speechMs: 0,
};

/** Advances by one level sample; `pauseMs` of silence after speech ends the sentence. */
export function stepPauseDetector(
  state: PauseDetectorState,
  level: number,
  pauseMs: number,
  tickMs = VOICE_LEVEL_TICK_MS,
): { readonly state: PauseDetectorState; readonly event: PauseDetectorEvent } {
  if (!state.speaking) {
    const loudMs = level >= SPEECH_START_LEVEL ? state.loudMs + tickMs : 0;
    if (loudMs < SPEECH_START_MS) {
      return {
        state: { ...INITIAL_PAUSE_DETECTOR, loudMs, silentMs: state.silentMs + tickMs },
        event: null,
      };
    }
    return { state: { speaking: true, loudMs: 0, silentMs: 0, speechMs: loudMs }, event: "start" };
  }
  if (level >= SPEECH_CONTINUE_LEVEL) {
    return {
      state: { ...state, silentMs: 0, speechMs: state.speechMs + tickMs },
      event: null,
    };
  }
  const silentMs = state.silentMs + tickMs;
  if (silentMs < pauseMs) return { state: { ...state, silentMs }, event: null };
  return {
    state: { ...INITIAL_PAUSE_DETECTOR, silentMs },
    event: state.speechMs >= MIN_SPEECH_MS ? "end" : "discard",
  };
}

/** "Stop" or "Stopp" on its own interrupts the agent; anything longer is an ordinary sentence. */
export function isVoiceModeStopWord(text: string): boolean {
  const word = text.toLocaleLowerCase().replaceAll(/[\p{P}\p{S}\s]/gu, "");
  return word === "stop" || word === "stopp";
}

/**
 * AssemblyAI ends a confident turn after `min` and forces one after `max` of silence. The pause
 * setting is the confident case; hesitating mid-sentence gets twice as long.
 */
export function assemblyAiTurnSilence(pauseMs: number) {
  return { min: pauseMs, max: Math.min(10_000, pauseMs * 2) };
}
