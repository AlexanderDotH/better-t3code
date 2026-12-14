export type LiveWord = {
  readonly id: number;
  /** Whitespace in front of the word, kept apart so a revision highlights only the word. */
  readonly lead: string;
  readonly text: string;
  /** This word replaced, corrected, or went in between words that were already on screen. */
  readonly revised: boolean;
};

export type LiveTranscriptState = {
  readonly text: string;
  readonly words: ReadonlyArray<LiveWord>;
  readonly nextId: number;
};

export const EMPTY_LIVE_TRANSCRIPT: LiveTranscriptState = { text: "", words: [], nextId: 0 };

// A larger rewrite is a new text, not a correction someone could follow word by word.
const MAX_COMPARED_CELLS = 160_000;

// Splits languages without spaces too, and keeps punctuation apart from its word.
const segmenter = new Intl.Segmenter(undefined, { granularity: "word" });

function splitWords(text: string): Array<Pick<LiveWord, "lead" | "text">> {
  const words: Array<Pick<LiveWord, "lead" | "text">> = [];
  let lead = "";
  for (const { segment } of segmenter.segment(text)) {
    if (segment.trim().length === 0) {
      lead += segment;
      continue;
    }
    words.push({ lead, text: segment });
    lead = "";
  }
  return words;
}

/** Pairs of equal words, in order, as [previous index, next index]. */
function matchWords(
  previous: ReadonlyArray<LiveWord>,
  next: ReadonlyArray<Pick<LiveWord, "text">>,
): Array<readonly [number, number]> {
  const width = next.length + 1;
  const lengths = new Uint16Array((previous.length + 1) * width);
  for (let a = previous.length - 1; a >= 0; a -= 1) {
    for (let b = next.length - 1; b >= 0; b -= 1) {
      lengths[a * width + b] =
        previous[a]!.text === next[b]!.text
          ? lengths[(a + 1) * width + b + 1]! + 1
          : Math.max(lengths[(a + 1) * width + b]!, lengths[a * width + b + 1]!);
    }
  }
  const pairs: Array<readonly [number, number]> = [];
  let a = 0;
  let b = 0;
  while (a < previous.length && b < next.length) {
    if (previous[a]!.text === next[b]!.text) pairs.push([a++, b++]);
    else if (lengths[(a + 1) * width + b]! >= lengths[a * width + b + 1]!) a += 1;
    else b += 1;
  }
  return pairs;
}

/**
 * Carries the words on screen over to the next version of a live transcript. Words that stay keep
 * their id; a word that changes what was already there is marked as revised, while new words at
 * the end, or a last word that is still being completed, are ordinary growth.
 */
export function advanceLiveTranscript(
  previous: LiveTranscriptState,
  text: string,
): LiveTranscriptState {
  if (previous.text === text) return previous;

  // Updates usually touch the end, so only the words from the first difference on are compared.
  let shared = 0;
  const limit = Math.min(previous.text.length, text.length);
  while (shared < limit && previous.text[shared] === text[shared]) shared += 1;
  let kept = 0;
  let offset = 0;
  for (const word of previous.words) {
    const end = offset + word.lead.length + word.text.length;
    if (end >= shared) break;
    offset = end;
    kept += 1;
  }

  const before = previous.words.slice(kept);
  const after = splitWords(text.slice(offset));
  const comparable = before.length * after.length <= MAX_COMPARED_CELLS;
  const pairs = comparable ? matchWords(before, after) : [];
  const words = previous.words.slice(0, kept);
  let nextId = previous.nextId;
  let a = 0;
  let b = 0;
  for (const [matchA, matchB] of [...pairs, [before.length, after.length] as const]) {
    const atEnd = matchA === before.length;
    const replaced = matchA - a;
    for (let index = b; index < matchB; index += 1) {
      const position = index - b;
      const word = after[index]!;
      const completesLastWord =
        atEnd && position === replaced - 1 && word.text.startsWith(before[a + position]!.text);
      words.push({
        ...word,
        id: nextId++,
        revised: comparable && (atEnd ? position < replaced && !completesLastWord : true),
      });
    }
    if (!atEnd) words.push({ ...before[matchA]!, lead: after[matchB]!.lead });
    a = matchA + 1;
    b = matchB + 1;
  }
  return { text, words, nextId };
}
