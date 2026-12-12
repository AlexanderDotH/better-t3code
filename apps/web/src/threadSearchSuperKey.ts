/** The longest hold, from the first modifier down to the last one up, that still counts as a tap. */
export const SUPER_KEY_TAP_MAX_MS = 600;

const TAP_KEYS = new Set(["Meta", "Control"]);

export type SuperKeyTapState =
  | { readonly phase: "idle" }
  | {
      readonly phase: "holding";
      readonly startedAt: number;
      readonly down: ReadonlySet<string>;
      readonly both: boolean;
      /** Another key, a click or a scroll happened during the hold, so it is a chord. */
      readonly spoiled: boolean;
    };

export type SuperKeyTapEvent =
  | {
      readonly type: "keydown";
      readonly key: string;
      readonly at: number;
      readonly composing: boolean;
      readonly shiftKey: boolean;
      readonly altKey: boolean;
    }
  | { readonly type: "keyup"; readonly key: string; readonly at: number }
  | { readonly type: "interrupt" };

export const SUPER_KEY_IDLE: SuperKeyTapState = { phase: "idle" };

/**
 * ⌘ and ⌃ (Ctrl and the Windows key elsewhere) pressed together with nothing else, then released
 * within the tap window. The tap fires on the last release.
 */
export function reduceSuperKeyTap(
  state: SuperKeyTapState,
  event: SuperKeyTapEvent,
): { readonly state: SuperKeyTapState; readonly fire: boolean } {
  const idle = { state: SUPER_KEY_IDLE, fire: false };
  if (event.type === "interrupt") return idle;
  if (event.type === "keydown") {
    if (event.composing) return idle;
    if (!TAP_KEYS.has(event.key)) {
      return state.phase === "holding" ? { state: { ...state, spoiled: true }, fire: false } : idle;
    }
    const down = new Set(state.phase === "holding" ? state.down : []).add(event.key);
    return {
      state: {
        phase: "holding",
        startedAt: state.phase === "holding" ? state.startedAt : event.at,
        down,
        both: (state.phase === "holding" && state.both) || down.size === TAP_KEYS.size,
        spoiled: (state.phase === "holding" && state.spoiled) || event.shiftKey || event.altKey,
      },
      fire: false,
    };
  }
  if (state.phase !== "holding" || !state.down.has(event.key)) return idle;
  const down = new Set(state.down);
  down.delete(event.key);
  if (down.size > 0) return { state: { ...state, down }, fire: false };
  return {
    state: SUPER_KEY_IDLE,
    fire: state.both && !state.spoiled && event.at - state.startedAt <= SUPER_KEY_TAP_MAX_MS,
  };
}

/** Listens on `target` and calls `onTap` for each tap; returns the cleanup. */
export function listenForSuperKeyTap(target: Window, onTap: () => void): () => void {
  let state = SUPER_KEY_IDLE;
  const apply = (event: SuperKeyTapEvent) => {
    const next = reduceSuperKeyTap(state, event);
    state = next.state;
    if (next.fire) onTap();
  };
  const onKeyDown = (event: KeyboardEvent) =>
    apply({
      type: "keydown",
      key: event.key,
      at: event.timeStamp,
      composing: event.isComposing || event.keyCode === 229,
      shiftKey: event.shiftKey,
      altKey: event.altKey,
    });
  const onKeyUp = (event: KeyboardEvent) =>
    apply({ type: "keyup", key: event.key, at: event.timeStamp });
  const interrupt = () => apply({ type: "interrupt" });
  const options = { capture: true } as const;
  target.addEventListener("keydown", onKeyDown, options);
  target.addEventListener("keyup", onKeyUp, options);
  target.addEventListener("blur", interrupt);
  target.addEventListener("pointerdown", interrupt, options);
  target.addEventListener("wheel", interrupt, { capture: true, passive: true });
  target.addEventListener("compositionstart", interrupt, options);
  return () => {
    target.removeEventListener("keydown", onKeyDown, options);
    target.removeEventListener("keyup", onKeyUp, options);
    target.removeEventListener("blur", interrupt);
    target.removeEventListener("pointerdown", interrupt, options);
    target.removeEventListener("wheel", interrupt, options);
    target.removeEventListener("compositionstart", interrupt, options);
  };
}
