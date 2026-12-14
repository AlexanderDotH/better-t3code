export const MAX_STREAMING_TEXT_MOTION_GRAPHEMES = 512;
const STREAMING_TEXT_MOTION_EWMA_FACTOR = 0.35;
const STREAMING_TEXT_RATE_MEMORY_MS = 200;
const STREAMING_TEXT_BURST_WINDOW_MS = 250;

const SLOW_RATE_GRAPHEMES_PER_SECOND = 20;
const FAST_RATE_GRAPHEMES_PER_SECOND = 180;
const SLOW_DURATION_MS = 360;
const FAST_DURATION_MS = 180;
const SLOW_STAGGER_WINDOW_MS = 120;
const FAST_STAGGER_WINDOW_MS = 270;
const SLOW_STAGGER_STEP_MS = 24;
const FAST_STAGGER_STEP_MS = 8;
export const MAX_STREAMING_TEXT_MOTION_REVEAL_MS = SLOW_DURATION_MS + SLOW_STAGGER_WINDOW_MS;

let cachedSegmenter: Intl.Segmenter | null = null;
let cachedSegmenterConstructor: typeof Intl.Segmenter | undefined;

export interface StreamingTextGrapheme {
  readonly text: string;
  readonly index: number;
  readonly sourceOffset: number;
}

export interface StreamingTextAppend {
  readonly sourceStart: number;
  readonly sourceEnd: number;
  readonly text: string;
  readonly graphemes: readonly StreamingTextGrapheme[];
}

export interface StreamingTextMotionTiming {
  readonly durationMs: number;
  readonly staggerWindowMs: number;
  readonly staggerStepMs: number;
  readonly revealDeadlineMs: number;
}

export interface StreamingTextMotionFrame extends StreamingTextMotionTiming {
  readonly generation: number;
  readonly startedAtMs: number;
  readonly sourceStart: number;
  readonly sourceEnd: number;
  readonly graphemeCount: number;
  readonly smoothedRate: number;
}

export interface StreamingTextMotionFrameResult {
  readonly frame: StreamingTextMotionFrame | null;
  readonly smoothedRate: number;
}

export interface StreamingTextMotionAnimationTiming {
  readonly delayMs: number;
  readonly durationMs: number;
}

export interface RenderedStreamingTextSuffix {
  readonly renderedStart: number;
  readonly sourceStart: number;
  readonly text: string;
  readonly graphemes: readonly StreamingTextGrapheme[];
}

export interface RenderedStreamingTextRange extends RenderedStreamingTextSuffix {
  readonly renderedEnd: number;
}

interface CreateStreamingTextMotionFrameInput {
  readonly append: StreamingTextAppend;
  readonly elapsedMs: number | null;
  readonly generation: number;
  readonly previousRate: number | undefined;
  readonly startedAtMs?: number;
  readonly speed?: number;
}

interface MapSourceAppendInput {
  readonly frame: StreamingTextMotionFrame;
  readonly source: string;
  readonly sourceStart: number;
  readonly sourceEnd: number;
  readonly renderedText: string;
}

export function segmentStreamingTextGraphemes(
  text: string,
  sourceOffset = 0,
): readonly StreamingTextGrapheme[] {
  const segmenter = getGraphemeSegmenter();
  if (segmenter === null) {
    return segmentCodePoints(text, sourceOffset);
  }

  return Array.from(segmenter.segment(text), ({ segment, index }, graphemeIndex) => ({
    text: segment,
    index: graphemeIndex,
    sourceOffset: sourceOffset + index,
  }));
}

function getGraphemeSegmenter(): Intl.Segmenter | null {
  const Segmenter = Intl.Segmenter;
  if (typeof Segmenter !== "function") {
    cachedSegmenter = null;
    cachedSegmenterConstructor = undefined;
    return null;
  }
  if (cachedSegmenter === null || cachedSegmenterConstructor !== Segmenter) {
    cachedSegmenter = new Segmenter(undefined, { granularity: "grapheme" });
    cachedSegmenterConstructor = Segmenter;
  }
  return cachedSegmenter;
}

export function detectStreamingTextAppend(
  previousText: string,
  nextText: string,
): StreamingTextAppend | null {
  if (nextText.length <= previousText.length || !nextText.startsWith(previousText)) {
    return null;
  }

  const sourceStart = findStreamingAppendSourceStart(previousText.length, nextText);
  const text = nextText.slice(sourceStart);
  return {
    sourceStart,
    sourceEnd: nextText.length,
    text,
    graphemes: segmentStreamingTextGraphemes(text, sourceStart),
  };
}

function findStreamingAppendSourceStart(previousLength: number, nextText: string): number {
  const segmenter = getGraphemeSegmenter();
  if (segmenter !== null) {
    return segmenter.segment(nextText).containing(previousLength)?.index ?? previousLength;
  }

  const previousCodeUnit = nextText.charCodeAt(previousLength - 1);
  const nextCodeUnit = nextText.charCodeAt(previousLength);
  const splitsSurrogatePair =
    previousCodeUnit >= 0xd800 &&
    previousCodeUnit <= 0xdbff &&
    nextCodeUnit >= 0xdc00 &&
    nextCodeUnit <= 0xdfff;
  return splitsSurrogatePair ? previousLength - 1 : previousLength;
}

export function smoothStreamingTextRate(
  previousRate: number | undefined,
  observedRate: number,
  elapsedMs: number | null = null,
): number {
  if (previousRate === undefined || !Number.isFinite(previousRate)) {
    return observedRate;
  }
  const weight =
    elapsedMs !== null && Number.isFinite(elapsedMs) && elapsedMs > 0
      ? 1 - Math.exp(-elapsedMs / STREAMING_TEXT_RATE_MEMORY_MS)
      : STREAMING_TEXT_MOTION_EWMA_FACTOR;
  return previousRate * (1 - weight) + observedRate * weight;
}

export function calculateStreamingTextMotionTiming(
  graphemesPerSecond: number,
  graphemeCount: number,
  speed = 1,
): StreamingTextMotionTiming {
  // A buffered paragraph must catch up even when it arrives after a long pause.
  const burstRate = (graphemeCount * 1_000) / STREAMING_TEXT_BURST_WINDOW_MS;
  const progress = timingProgress(Math.max(graphemesPerSecond, burstRate));
  const durationMs = interpolate(SLOW_DURATION_MS, FAST_DURATION_MS, progress) / speed;
  const gaps = Math.max(0, graphemeCount - 1);
  const staggerWindowMs =
    Math.min(
      interpolate(SLOW_STAGGER_WINDOW_MS, FAST_STAGGER_WINDOW_MS, progress),
      gaps * interpolate(SLOW_STAGGER_STEP_MS, FAST_STAGGER_STEP_MS, progress),
    ) / speed;
  const staggerStepMs = gaps > 0 ? staggerWindowMs / gaps : 0;

  return {
    durationMs,
    staggerWindowMs,
    staggerStepMs,
    revealDeadlineMs: durationMs + staggerWindowMs,
  };
}

export function createStreamingTextMotionFrame({
  append,
  elapsedMs,
  generation,
  previousRate,
  startedAtMs = 0,
  speed = 1,
}: CreateStreamingTextMotionFrameInput): StreamingTextMotionFrameResult {
  const observedRate = observeStreamingTextRate(append.graphemes.length, elapsedMs, previousRate);
  const smoothedRate = smoothStreamingTextRate(previousRate, observedRate, elapsedMs);
  const animatedGraphemes = append.graphemes.slice(-MAX_STREAMING_TEXT_MOTION_GRAPHEMES);
  const sourceStart = animatedGraphemes[0]?.sourceOffset;
  if (sourceStart === undefined) return { frame: null, smoothedRate };

  return {
    frame: {
      ...calculateStreamingTextMotionTiming(
        Math.max(observedRate, smoothedRate),
        animatedGraphemes.length,
        speed,
      ),
      generation,
      startedAtMs,
      sourceStart,
      sourceEnd: append.sourceEnd,
      graphemeCount: animatedGraphemes.length,
      smoothedRate,
    },
    smoothedRate,
  };
}

/** Start after the preceding batch's last character, compressing a burst into one bounded reveal. */
export function continueStreamingTextMotion(
  previous: StreamingTextMotionFrame,
  frame: StreamingTextMotionFrame,
  speed = 1,
): StreamingTextMotionFrame {
  const budget = MAX_STREAMING_TEXT_MOTION_REVEAL_MS / speed;
  const minimumDuration = FAST_DURATION_MS / speed;
  // A faster setting can shorten the budget while the previous batch is still playing.
  const delay = Math.min(
    previous.startedAtMs + previous.staggerWindowMs - frame.startedAtMs,
    budget - minimumDuration,
  );
  if (delay <= 0) return frame;
  const remaining = budget - delay;
  const staggerWindowMs = Math.min(frame.staggerWindowMs, Math.max(0, remaining - minimumDuration));
  const durationMs = Math.min(frame.durationMs, remaining - staggerWindowMs);
  return {
    ...frame,
    startedAtMs: frame.startedAtMs + delay,
    staggerWindowMs,
    staggerStepMs: staggerWindowMs / Math.max(1, frame.graphemeCount - 1),
    durationMs,
    revealDeadlineMs: durationMs + staggerWindowMs,
  };
}

export function getStreamingTextMotionDelayMs(
  frame: StreamingTextMotionFrame,
  graphemeIndex: number,
  animationTimeMs = frame.startedAtMs,
): number {
  const lastIndex = Math.max(0, frame.graphemeCount - 1);
  const boundedIndex = Math.max(0, Math.min(lastIndex, graphemeIndex));
  const elapsedMs = animationTimeMs - frame.startedAtMs;
  return boundedIndex * frame.staggerStepMs - elapsedMs;
}

export function getStreamingTextMotionAnimationTiming(
  frame: StreamingTextMotionFrame,
  graphemeIndex: number,
  animationTimeMs: number,
): StreamingTextMotionAnimationTiming {
  return {
    delayMs: getStreamingTextMotionDelayMs(frame, graphemeIndex, animationTimeMs),
    durationMs: frame.durationMs,
  };
}

export function mapSourceFrameToRenderedText(
  input: MapSourceAppendInput,
): RenderedStreamingTextRange | null {
  const { frame, source, sourceStart, sourceEnd, renderedText } = input;
  if (!isValidSourceRange(source, sourceStart, sourceEnd)) {
    return null;
  }

  const renderedSourceRange = locateRenderedTextSourceRange(
    source,
    sourceStart,
    sourceEnd,
    renderedText,
  );
  if (renderedSourceRange !== null) {
    const mapped = mapFrameIntersectionToRenderedText({
      frame,
      source,
      renderedText,
      renderedSourceRange,
    });
    if (mapped !== null) {
      return mapped;
    }
  }

  const suffix = mapSourceAppendToRenderedSuffix(input);
  if (suffix === null) {
    return null;
  }
  return {
    ...suffix,
    renderedEnd: suffix.renderedStart + suffix.text.length,
  };
}

export function mapSourceAppendToRenderedSuffix({
  frame,
  source,
  sourceStart,
  sourceEnd,
  renderedText,
}: MapSourceAppendInput): RenderedStreamingTextSuffix | null {
  if (!isValidSourceRange(source, sourceStart, sourceEnd)) {
    return null;
  }

  const appendedSourceStart = Math.max(sourceStart, frame.sourceStart);
  const appendedSourceEnd = Math.min(sourceEnd, frame.sourceEnd);
  if (appendedSourceStart >= appendedSourceEnd) {
    return null;
  }

  const appendedSource = source.slice(appendedSourceStart, appendedSourceEnd);
  const renderedSuffix = longestRenderedSuffixPrefix(renderedText, appendedSource);
  if (renderedSuffix === null) {
    return null;
  }
  const renderedStart = renderedText.length - renderedSuffix.length;
  const sourceBeforeAppend = source.slice(sourceStart, appendedSourceStart);
  if (
    sourceBeforeAppend.length > 0 &&
    renderedText.slice(0, renderedStart) !== sourceBeforeAppend
  ) {
    return null;
  }
  const batchIndexOffset = segmentStreamingTextGraphemes(
    source.slice(frame.sourceStart, appendedSourceStart),
  ).length;

  return {
    renderedStart,
    sourceStart: appendedSourceStart,
    text: renderedSuffix,
    graphemes: segmentStreamingTextGraphemes(renderedSuffix, appendedSourceStart).map(
      (grapheme) => ({ ...grapheme, index: batchIndexOffset + grapheme.index }),
    ),
  };
}

function segmentCodePoints(text: string, sourceOffset: number): readonly StreamingTextGrapheme[] {
  const graphemes: StreamingTextGrapheme[] = [];
  let utf16Offset = 0;
  for (const codePoint of Array.from(text)) {
    graphemes.push({
      text: codePoint,
      index: graphemes.length,
      sourceOffset: sourceOffset + utf16Offset,
    });
    utf16Offset += codePoint.length;
  }
  return graphemes;
}

function timingProgress(graphemesPerSecond: number): number {
  const finiteRate = Number.isFinite(graphemesPerSecond)
    ? graphemesPerSecond
    : FAST_RATE_GRAPHEMES_PER_SECOND;
  return Math.max(
    0,
    Math.min(
      1,
      (finiteRate - SLOW_RATE_GRAPHEMES_PER_SECOND) /
        (FAST_RATE_GRAPHEMES_PER_SECOND - SLOW_RATE_GRAPHEMES_PER_SECOND),
    ),
  );
}

function interpolate(start: number, end: number, progress: number): number {
  return start + (end - start) * progress;
}

function observeStreamingTextRate(
  graphemeCount: number,
  elapsedMs: number | null,
  previousRate: number | undefined,
): number {
  if (elapsedMs !== null && Number.isFinite(elapsedMs) && elapsedMs > 0) {
    return (graphemeCount * 1_000) / elapsedMs;
  }
  return (
    previousRate ??
    Math.max(
      SLOW_RATE_GRAPHEMES_PER_SECOND,
      (graphemeCount * 1_000) / STREAMING_TEXT_BURST_WINDOW_MS,
    )
  );
}

function isValidSourceRange(source: string, start: number, end: number): boolean {
  return (
    Number.isInteger(start) &&
    Number.isInteger(end) &&
    start >= 0 &&
    start < end &&
    end <= source.length
  );
}

function locateRenderedTextSourceRange(
  source: string,
  sourceStart: number,
  sourceEnd: number,
  renderedText: string,
): SourceRange | null {
  if (renderedText.length === 0) {
    return null;
  }
  const sourceContainer = source.slice(sourceStart, sourceEnd);
  const relativeStart = sourceContainer.indexOf(renderedText);
  if (relativeStart < 0 || relativeStart !== sourceContainer.lastIndexOf(renderedText)) {
    return null;
  }
  const start = sourceStart + relativeStart;
  return { start, end: start + renderedText.length };
}

function mapFrameIntersectionToRenderedText({
  frame,
  source,
  renderedText,
  renderedSourceRange,
}: {
  readonly frame: StreamingTextMotionFrame;
  readonly source: string;
  readonly renderedText: string;
  readonly renderedSourceRange: SourceRange;
}): RenderedStreamingTextRange | null {
  const sourceStart = Math.max(frame.sourceStart, renderedSourceRange.start);
  const sourceEnd = Math.min(frame.sourceEnd, renderedSourceRange.end);
  if (sourceStart >= sourceEnd) {
    return null;
  }

  const renderedStart = sourceStart - renderedSourceRange.start;
  const renderedEnd = sourceEnd - renderedSourceRange.start;
  const text = source.slice(sourceStart, sourceEnd);
  if (renderedText.slice(renderedStart, renderedEnd) !== text) {
    return null;
  }
  const batchIndexOffset = segmentStreamingTextGraphemes(
    source.slice(frame.sourceStart, sourceStart),
  ).length;

  return {
    renderedStart,
    renderedEnd,
    sourceStart,
    text,
    graphemes: segmentStreamingTextGraphemes(text, sourceStart).map((grapheme) => ({
      ...grapheme,
      index: batchIndexOffset + grapheme.index,
    })),
  };
}

interface SourceRange {
  readonly start: number;
  readonly end: number;
}

function longestRenderedSuffixPrefix(renderedText: string, appendedSource: string): string | null {
  const graphemes = segmentStreamingTextGraphemes(appendedSource);
  for (let index = graphemes.length - 1; index >= 0; index -= 1) {
    const grapheme = graphemes[index];
    if (grapheme === undefined) continue;
    const prefixEnd = grapheme.sourceOffset + grapheme.text.length;
    const prefix = appendedSource.slice(0, prefixEnd);
    if (renderedText.endsWith(prefix)) return prefix;
  }
  return null;
}
