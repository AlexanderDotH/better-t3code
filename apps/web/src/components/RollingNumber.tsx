import { useState } from "react";

import { useMicroMotionActive } from "../hooks/useMicroMotionActive";
import { cn } from "../lib/utils";
import { mergeRollingSlots, rollingSlots } from "./RollingNumber.logic";

const DIGITS = ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9"];

// Every digit is laid out in the same spot and only moved from there, so the one at rest has no
// transform and sits on the baseline of the text around it. Digits stacked in one moving strip
// each snap to a whole pixel on their own and end up at different heights.
function DigitReel({ digit }: { digit: number }) {
  return (
    <span className="relative inline-block overflow-clip">
      <span className="invisible">{digit}</span>
      {DIGITS.map((reelDigit, value) => (
        <span
          key={reelDigit}
          className="absolute inset-0 text-center micro:transition-[translate] micro:micro-duration-340 micro:ease-drawer"
          style={{ translate: value === digit ? "none" : `0 ${(value - digit) * 100}%` }}
        >
          {reelDigit}
        </span>
      ))}
    </span>
  );
}

/**
 * Renders `text` unchanged unless micro-animations are on; then every digit rolls to its new value.
 * A slot keeps its power of ten across units, so 999 to 1K opens the leading 1, folds the three
 * nines shut behind it, and pulls the K up against the 1.
 */
export function RollingNumber({ text }: { text: string }) {
  const active = useMicroMotionActive();
  return active ? <RollingSlots text={text} /> : text;
}

function RollingSlots({ text }: { text: string }) {
  const [rolled, setRolled] = useState(() => ({ text, slots: rollingSlots(text) }));
  let slots = rolled.slots;
  if (rolled.text !== text) {
    slots = mergeRollingSlots(rolled.slots, rollingSlots(text));
    setRolled({ text, slots });
  }
  return (
    <span className="whitespace-nowrap tabular-nums">
      <span className="sr-only">{text}</span>
      <span aria-hidden="true" className="select-none">
        {slots.map((slot) => (
          <span
            key={slot.key}
            data-rolling-slot={slot.phase}
            // The track folds with its character, so the neighbors close the gap as it shuts.
            className={cn(
              "inline-grid micro:transition-[grid-template-columns] micro:micro-duration-340 micro:ease-drawer",
              slot.phase === "leaving" ? "grid-cols-[0fr]" : "grid-cols-[1fr]",
              slot.phase === "entering" && "micro:starting:grid-cols-[0fr]",
            )}
            onTransitionEnd={(event) => {
              if (slot.phase !== "leaving" || event.target !== event.currentTarget) return;
              setRolled((current) => ({
                ...current,
                slots: current.slots.filter(
                  (other) => other.key !== slot.key || other.phase !== "leaving",
                ),
              }));
            }}
          >
            <span
              className={cn(
                "flex min-w-0 justify-center micro:transition-[scale,opacity,translate] micro:micro-duration-340 micro:ease-drawer",
                slot.phase === "leaving" && "scale-x-0 opacity-0",
                slot.phase === "entering" &&
                  (slot.digit === null
                    ? "micro:starting:translate-x-[0.6em] micro:starting:scale-50 micro:starting:opacity-0"
                    : "micro:starting:translate-y-1/2 micro:starting:scale-x-0 micro:starting:opacity-0"),
              )}
            >
              {slot.digit === null ? slot.character : <DigitReel digit={slot.digit} />}
            </span>
          </span>
        ))}
      </span>
    </span>
  );
}
