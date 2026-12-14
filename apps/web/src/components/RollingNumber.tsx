import { useMicroMotionActive } from "../hooks/useMicroMotionActive";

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
 * Slots are keyed from the right so the ones place keeps its reel when the number grows.
 */
export function RollingNumber({ text }: { text: string }) {
  const active = useMicroMotionActive();
  if (!active) return text;
  const characters = [...text];
  return (
    <span className="tabular-nums">
      <span className="sr-only">{text}</span>
      <span aria-hidden="true" className="select-none">
        {characters.map((character, index) => {
          const place = characters.length - index;
          return character >= "0" && character <= "9" ? (
            <DigitReel key={`digit:${place}`} digit={Number(character)} />
          ) : (
            <span key={`text:${place}:${character}`}>{character}</span>
          );
        })}
      </span>
    </span>
  );
}
