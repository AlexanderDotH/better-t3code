const UNIT_EXPONENTS: Readonly<Record<string, number>> = { K: 3, M: 6, B: 9 };

export interface RollingSlot {
  readonly key: string;
  /** The power of ten a digit stands for; other characters sort between the digits around them. */
  readonly position: number;
  readonly character: string;
  readonly digit: number | null;
  readonly phase: "entering" | "resting" | "leaving";
}

/** Splits `text` into slots keyed by what each character stands for, read from the right. */
export function rollingSlots(text: string): ReadonlyArray<RollingSlot> {
  const characters = [...text];
  const unit = characters.at(-1) ?? "";
  const exponent = UNIT_EXPONENTS[unit];
  const slots: RollingSlot[] = [];
  let place = 0;
  if (exponent !== undefined) {
    characters.pop();
    slots.push({
      key: `unit:${unit}`,
      position: -1,
      character: unit,
      digit: null,
      phase: "resting",
    });
    // A short number has no grouping, so its only separator splits off the fraction.
    const fraction = characters.toReversed().findIndex((character) => !isDigit(character));
    place = exponent - Math.max(0, fraction);
  }
  for (const [index, character] of characters.toReversed().entries()) {
    if (isDigit(character)) {
      slots.push({
        key: `digit:${place}`,
        position: place,
        character,
        digit: Number(character),
        phase: "resting",
      });
      place += 1;
    } else {
      slots.push({
        key: `text:${place}:${index - place}:${character}`,
        position: place - 0.5,
        character,
        digit: null,
        phase: "resting",
      });
    }
  }
  return slots.reverse();
}

function isDigit(character: string) {
  return character >= "0" && character <= "9";
}

/** Keeps the slots that are gone in their place as `leaving`, so they can fold shut. */
export function mergeRollingSlots(
  previous: ReadonlyArray<RollingSlot>,
  next: ReadonlyArray<RollingSlot>,
): ReadonlyArray<RollingSlot> {
  const shown = new Map(previous.map((slot) => [slot.key, slot.phase]));
  const kept = new Set(next.map((slot) => slot.key));
  return [
    ...next.map((slot): RollingSlot => {
      const phase = shown.get(slot.key);
      return phase === undefined ? { ...slot, phase: "entering" } : { ...slot, phase: "resting" };
    }),
    ...previous
      .filter((slot) => !kept.has(slot.key))
      .map((slot): RollingSlot => ({ ...slot, phase: "leaving" })),
  ].toSorted((left, right) => right.position - left.position);
}
