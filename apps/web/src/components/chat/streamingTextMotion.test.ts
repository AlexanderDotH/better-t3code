import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { Fragment, createElement, useLayoutEffect } from "react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import {
  calculateStreamingTextMotionTiming,
  MAX_STREAMING_TEXT_MOTION_REVEAL_MS,
  createStreamingTextMotionFrame,
  detectStreamingTextAppend,
  getStreamingTextMotionAnimationTiming,
  getStreamingTextMotionDelayMs,
  mapSourceAppendToRenderedSuffix,
  mapSourceFrameToRenderedText,
  segmentStreamingTextGraphemes,
  smoothStreamingTextRate,
} from "./streamingTextMotion";
import {
  advanceStreamingTextMotionCommit,
  clearCompletedStreamingTextMotionSequence,
  type StreamingTextMotionSnapshot,
  useStreamingTextMotion,
} from "./useStreamingTextMotion";

const nativeSegmenter = Intl.Segmenter;

afterEach(() => {
  Object.defineProperty(Intl, "Segmenter", {
    configurable: true,
    value: nativeSegmenter,
    writable: true,
  });
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function installStreamingMotionTestDom() {
  const motionListeners = new Set<() => void>();
  const motionQuery = {
    matches: false,
    addEventListener: (_event: string, listener: () => void) => motionListeners.add(listener),
    removeEventListener: (_event: string, listener: () => void) => motionListeners.delete(listener),
  };
  const callbacks = new Map<number, FrameRequestCallback>();
  let nextFrameId = 0;
  const document = { visibilityState: "visible", addEventListener() {}, removeEventListener() {} };
  const window = {
    document,
    matchMedia: () => motionQuery,
    setInterval: globalThis.setInterval,
    clearInterval: globalThis.clearInterval,
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
    requestAnimationFrame: (callback: FrameRequestCallback) => {
      nextFrameId += 1;
      callbacks.set(nextFrameId, callback);
      return nextFrameId;
    },
    cancelAnimationFrame: (frameId: number) => {
      callbacks.delete(frameId);
    },
    addEventListener() {},
    removeEventListener() {},
  };
  vi.stubGlobal("document", document);
  vi.stubGlobal("window", window);
  return {
    callbacks,
    document,
    setReducedMotion(matches: boolean) {
      motionQuery.matches = matches;
      for (const listener of motionListeners) listener();
    },
  };
}

function StreamingTextMotionHarness({
  text,
  isStreaming,
  onSnapshot,
}: {
  readonly text: string;
  readonly isStreaming: boolean;
  readonly onSnapshot?: (snapshot: StreamingTextMotionSnapshot) => void;
}) {
  const snapshot = useStreamingTextMotion({
    text,
    streamId: "message-1",
    isStreaming,
    animateInitialStreamChunk: false,
  });
  useLayoutEffect(() => {
    onSnapshot?.(snapshot);
  }, [onSnapshot, snapshot]);
  return null;
}

describe("streaming text graphemes", () => {
  it("keeps emoji families, flags, and combining accents intact", () => {
    const input = "A👨‍👩‍👧‍👦🇩🇪e\u0301";

    const graphemes = segmentStreamingTextGraphemes(input, 7);

    expect(graphemes.map(({ text }) => text)).toEqual(["A", "👨‍👩‍👧‍👦", "🇩🇪", "e\u0301"]);
    expect(graphemes.map(({ sourceOffset }) => sourceOffset)).toEqual([7, 8, 19, 23]);
  });

  it("falls back to Unicode code points when Intl.Segmenter is unavailable", () => {
    Object.defineProperty(Intl, "Segmenter", {
      configurable: true,
      value: undefined,
      writable: true,
    });

    expect(segmentStreamingTextGraphemes("A😀", 3)).toEqual([
      { index: 0, sourceOffset: 3, text: "A" },
      { index: 1, sourceOffset: 4, text: "😀" },
    ]);
  });
});

describe("streaming append detection", () => {
  it("returns the exact append boundary and Unicode graphemes", () => {
    const append = detectStreamingTextAppend("Hello ", "Hello 👋🏽!");

    expect(append).toEqual({
      sourceStart: 6,
      sourceEnd: 11,
      text: "👋🏽!",
      graphemes: [
        { index: 0, sourceOffset: 6, text: "👋🏽" },
        { index: 1, sourceOffset: 10, text: "!" },
      ],
    });
  });

  it("moves the append boundary back when provider deltas split a visual character", () => {
    expect(detectStreamingTextAppend("e", "e\u0301")).toEqual({
      sourceStart: 0,
      sourceEnd: 2,
      text: "e\u0301",
      graphemes: [{ index: 0, sourceOffset: 0, text: "e\u0301" }],
    });
    expect(detectStreamingTextAppend("👨", "👨‍👩")).toEqual({
      sourceStart: 0,
      sourceEnd: 5,
      text: "👨‍👩",
      graphemes: [{ index: 0, sourceOffset: 0, text: "👨‍👩" }],
    });
  });

  it("rejects unchanged, replaced, and truncated text", () => {
    expect(detectStreamingTextAppend("same", "same")).toBeNull();
    expect(detectStreamingTextAppend("word", "ward")).toBeNull();
    expect(detectStreamingTextAppend("longer", "long")).toBeNull();
  });
});

describe("adaptive streaming timing", () => {
  it("uses the slow-output budget at 20 graphemes per second", () => {
    expect(calculateStreamingTextMotionTiming(20, 4)).toEqual({
      durationMs: 360,
      staggerWindowMs: 72,
      staggerStepMs: 24,
      revealDeadlineMs: 432,
    });
  });

  it("uses the fast-output budget at 180 graphemes per second", () => {
    expect(calculateStreamingTextMotionTiming(180, 4)).toEqual({
      durationMs: 180,
      staggerWindowMs: 24,
      staggerStepMs: 8,
      revealDeadlineMs: 204,
    });
  });

  it("interpolates between rates without stretching a short batch across the entire stagger window", () => {
    const timing = calculateStreamingTextMotionTiming(100, 2);

    expect(timing).toEqual({
      durationMs: 270,
      staggerWindowMs: 16,
      staggerStepMs: 16,
      revealDeadlineMs: 286,
    });
    expect(timing.revealDeadlineMs).toBeLessThanOrEqual(MAX_STREAMING_TEXT_MOTION_REVEAL_MS);
  });

  it("uses no stagger for a one-grapheme batch", () => {
    expect(calculateStreamingTextMotionTiming(20, 1)).toEqual({
      durationMs: 360,
      staggerWindowMs: 0,
      staggerStepMs: 0,
      revealDeadlineMs: 360,
    });
  });

  it("smooths observed output using an EWMA factor of 0.35", () => {
    expect(smoothStreamingTextRate(undefined, 80)).toBe(80);
    expect(smoothStreamingTextRate(80, 180)).toBe(115);
  });

  it("speeds up immediately for a burst and slows back down after sparse output", () => {
    const sparse = createStreamingTextMotionFrame({
      append: detectStreamingTextAppend("", "a")!,
      elapsedMs: 500,
      generation: 1,
      previousRate: undefined,
    });
    const burst = createStreamingTextMotionFrame({
      append: detectStreamingTextAppend("", "a".repeat(120))!,
      elapsedMs: 40,
      generation: 2,
      previousRate: sparse.smoothedRate,
    });
    const sparseAgain = createStreamingTextMotionFrame({
      append: detectStreamingTextAppend("", "b")!,
      elapsedMs: 1_000,
      generation: 3,
      previousRate: burst.smoothedRate,
    });
    expect(burst.frame!.durationMs).toBeLessThan(sparse.frame!.durationMs);
    expect(burst.frame!.staggerWindowMs).toBeGreaterThan(sparse.frame!.staggerWindowMs);
    expect(sparseAgain.frame!.durationMs).toBeGreaterThan(burst.frame!.durationMs);
    expect(sparseAgain.frame!.durationMs).toBe(sparse.frame!.durationMs);
  });

  it("keeps buffered paragraphs visibly staggered within the same reveal budget", () => {
    const append = detectStreamingTextAppend("", "hello")!;
    const slow = createStreamingTextMotionFrame({
      append,
      elapsedMs: 500,
      generation: 1,
      previousRate: undefined,
    });
    const fast = createStreamingTextMotionFrame({
      append,
      elapsedMs: 20,
      generation: 2,
      previousRate: slow.smoothedRate,
    });
    const buffered = createStreamingTextMotionFrame({
      append: detectStreamingTextAppend("", "hello ".repeat(40))!,
      elapsedMs: 5_000,
      generation: 3,
      previousRate: fast.smoothedRate,
    });
    expect(fast.frame!.durationMs).toBeLessThan(slow.frame!.durationMs);
    expect(buffered.frame!.revealDeadlineMs).toBeLessThan(slow.frame!.revealDeadlineMs);
    expect(buffered.frame!.staggerWindowMs).toBe(270);
    for (const rate of [0, 20, 50, 100, 180, 5_000]) {
      for (const count of [1, 4, 16, 64, 512]) {
        expect(
          calculateStreamingTextMotionTiming(rate, count).revealDeadlineMs,
        ).toBeLessThanOrEqual(MAX_STREAMING_TEXT_MOTION_REVEAL_MS);
      }
    }
  });

  it("animates only the newest 512 graphemes of an oversized Unicode append", () => {
    const previousText = "seed:";
    const skippedGrapheme = "👨‍👩‍👧‍👦";
    const animatedText = `e\u0301${"x".repeat(511)}`;
    const text = `${previousText}${skippedGrapheme}${animatedText}`;
    const append = detectStreamingTextAppend(previousText, text)!;
    const result = createStreamingTextMotionFrame({
      append,
      elapsedMs: 100,
      generation: 1,
      previousRate: undefined,
    });
    const sourceStart = previousText.length + skippedGrapheme.length;

    expect(append.text).toBe(`${skippedGrapheme}${animatedText}`);
    expect(result.frame).toMatchObject({
      graphemeCount: 512,
      sourceEnd: text.length,
      sourceStart,
    });
    expect(result.smoothedRate).toBe(5_130);
    const mapped = mapSourceFrameToRenderedText({
      frame: result.frame!,
      source: text,
      sourceStart: 0,
      sourceEnd: text.length,
      renderedText: text,
    });

    expect(mapped).toMatchObject({
      renderedStart: sourceStart,
      sourceStart,
      text: animatedText,
    });
    expect(mapped?.graphemes).toHaveLength(512);
    expect(mapped?.graphemes[0]).toEqual({
      index: 0,
      sourceOffset: sourceStart,
      text: "e\u0301",
    });
  });

  it("divides one stagger window across the batch", () => {
    const append = detectStreamingTextAppend("", "abcd");
    const result = createStreamingTextMotionFrame({
      append: append!,
      elapsedMs: 200,
      generation: 7,
      previousRate: undefined,
    });

    expect(result.frame?.generation).toBe(7);
    expect(getStreamingTextMotionDelayMs(result.frame!, 0)).toBe(0);
    expect(getStreamingTextMotionDelayMs(result.frame!, 3)).toBe(72);
    expect(result.frame?.revealDeadlineMs).toBe(432);
  });

  it("resumes retained character motion when a renderer remounts its spans", () => {
    const append = detectStreamingTextAppend("", "x");
    const result = createStreamingTextMotionFrame({
      append: append!,
      elapsedMs: 100,
      generation: 1,
      previousRate: undefined,
      startedAtMs: 100,
    });

    expect(getStreamingTextMotionDelayMs(result.frame!, 0, 150)).toBe(-50);
    expect(getStreamingTextMotionAnimationTiming(result.frame!, 0, 150)).toEqual({
      delayMs: -50,
      durationMs: 360,
    });
  });
});

describe("Markdown source reconciliation", () => {
  it("maps a retained frame after a later provider delta extends the rendered text", () => {
    const append = detectStreamingTextAppend("seed", "seed!");
    const result = createStreamingTextMotionFrame({
      append: append!,
      elapsedMs: 100,
      generation: 1,
      previousRate: undefined,
    });

    expect(
      mapSourceFrameToRenderedText({
        frame: result.frame!,
        source: "seed!?",
        sourceStart: 0,
        sourceEnd: 6,
        renderedText: "seed!?",
      }),
    ).toEqual({
      renderedStart: 4,
      renderedEnd: 5,
      sourceStart: 4,
      text: "!",
      graphemes: [{ index: 0, sourceOffset: 4, text: "!" }],
    });
  });

  it("maps only the appended visible suffix across a Markdown structure transition", () => {
    const source = "**world**";
    const append = detectStreamingTextAppend("**wor", source);
    const result = createStreamingTextMotionFrame({
      append: append!,
      elapsedMs: 100,
      generation: 4,
      previousRate: undefined,
    });

    const mapped = mapSourceAppendToRenderedSuffix({
      frame: result.frame!,
      source,
      sourceStart: 2,
      sourceEnd: 7,
      renderedText: "world",
    });

    expect(mapped).toEqual({
      renderedStart: 3,
      sourceStart: 5,
      text: "ld",
      graphemes: [
        { index: 0, sourceOffset: 5, text: "l" },
        { index: 1, sourceOffset: 6, text: "d" },
      ],
    });
    expect(
      mapSourceFrameToRenderedText({
        frame: result.frame!,
        source,
        sourceStart: 2,
        sourceEnd: source.length,
        renderedText: "world",
      }),
    ).toEqual({ ...mapped!, renderedEnd: 5 });
  });

  it("excludes appended closing Markdown syntax from a rendered suffix", () => {
    const source = "**world**";
    const append = detectStreamingTextAppend("**wor", source);
    const result = createStreamingTextMotionFrame({
      append: append!,
      elapsedMs: 100,
      generation: 4,
      previousRate: undefined,
    });

    const mapped = mapSourceAppendToRenderedSuffix({
      frame: result.frame!,
      source,
      sourceStart: 2,
      sourceEnd: source.length,
      renderedText: "world",
    });

    expect(mapped?.text).toBe("ld");
    expect(mapped?.sourceStart).toBe(5);
    expect(mapped?.renderedStart).toBe(3);
  });

  it("maps a new text node that lies fully inside the appended source", () => {
    const source = "Hello [world](https://example.com)";
    const append = detectStreamingTextAppend("Hello ", source);
    const result = createStreamingTextMotionFrame({
      append: append!,
      elapsedMs: 100,
      generation: 1,
      previousRate: undefined,
    });

    const mapped = mapSourceAppendToRenderedSuffix({
      frame: result.frame!,
      source,
      sourceStart: 7,
      sourceEnd: 12,
      renderedText: "world",
    });

    expect(mapped?.text).toBe("world");
    expect(mapped?.renderedStart).toBe(0);
    expect(mapped?.graphemes[0]?.index).toBe(1);
  });

  it("declines animation when source positions cannot prove the rendered suffix", () => {
    const source = "Fish &amp; chips";
    const append = detectStreamingTextAppend("Fish ", source);
    const result = createStreamingTextMotionFrame({
      append: append!,
      elapsedMs: 100,
      generation: 1,
      previousRate: undefined,
    });

    expect(
      mapSourceAppendToRenderedSuffix({
        frame: result.frame!,
        source,
        sourceStart: 5,
        sourceEnd: source.length,
        renderedText: "& chips",
      }),
    ).toBeNull();
  });

  it("rejects an incidental suffix match when the pre-append source does not reconcile", () => {
    const source = "priorl!";
    const append = detectStreamingTextAppend("prior", source);
    const result = createStreamingTextMotionFrame({
      append: append!,
      elapsedMs: 100,
      generation: 1,
      previousRate: undefined,
    });

    expect(
      mapSourceAppendToRenderedSuffix({
        frame: result.frame!,
        source,
        sourceStart: 0,
        sourceEnd: source.length,
        renderedText: "mismatchl",
      }),
    ).toBeNull();
  });

  it("ignores text nodes that end before the append boundary", () => {
    const source = "old new";
    const append = detectStreamingTextAppend("old ", source);
    const result = createStreamingTextMotionFrame({
      append: append!,
      elapsedMs: 100,
      generation: 1,
      previousRate: undefined,
    });

    expect(
      mapSourceAppendToRenderedSuffix({
        frame: result.frame!,
        source,
        sourceStart: 0,
        sourceEnd: 3,
        renderedText: "old",
      }),
    ).toBeNull();
  });
});

describe("streaming motion commit lifecycle", () => {
  it("finishes the active reveal and animates text delivered with the completion event", () => {
    const input = {
      animateInitialStreamChunk: true,
      isStreaming: true,
      isVisible: true,
      nowMs: 100,
      streamId: "message-1",
      text: "First",
    };
    const active = advanceStreamingTextMotionCommit(null, input);
    const completed = advanceStreamingTextMotionCommit(active, {
      ...input,
      isStreaming: false,
      nowMs: 101,
    });
    expect(completed.frames).toBe(active.frames);

    const finalAppend = advanceStreamingTextMotionCommit(active, {
      ...input,
      isStreaming: false,
      nowMs: 101,
      text: "First final",
    });
    const first = finalAppend.frames[0]!;
    const last = finalAppend.frames.at(-1)!;
    expect(last).toMatchObject({ sourceStart: 5, sourceEnd: 11 });
    expect(getStreamingTextMotionDelayMs(last, 0, 101)).toBeGreaterThanOrEqual(
      getStreamingTextMotionDelayMs(first, first.graphemeCount - 1, 101),
    );
    expect(last.startedAtMs + last.revealDeadlineMs - 101).toBeLessThanOrEqual(
      MAX_STREAMING_TEXT_MOTION_REVEAL_MS,
    );
    expect(
      advanceStreamingTextMotionCommit(finalAppend, {
        ...input,
        enabled: false,
        isStreaming: false,
        nowMs: 102,
        text: "First final",
      }).frames,
    ).toHaveLength(0);
  });

  it("retires the completed reveal without an animation-frame loop", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    const { callbacks } = installStreamingMotionTestDom();
    let root!: ReactTestRenderer;
    await act(() => {
      root = create(createElement(Fragment));
    });
    const snapshots: StreamingTextMotionSnapshot[] = [];
    const onSnapshot = (snapshot: StreamingTextMotionSnapshot) => snapshots.push(snapshot);
    try {
      await act(() =>
        root.update(
          createElement(StreamingTextMotionHarness, {
            text: "",
            isStreaming: true,
            onSnapshot,
          }),
        ),
      );
      await act(() =>
        root.update(
          createElement(StreamingTextMotionHarness, {
            text: "Final",
            isStreaming: false,
            onSnapshot,
          }),
        ),
      );
      expect(snapshots.at(-1)?.frames).toHaveLength(1);
      expect(callbacks.size).toBe(0);
      await act(() => {
        vi.advanceTimersByTime(MAX_STREAMING_TEXT_MOTION_REVEAL_MS);
      });
      expect(snapshots.at(-1)?.frames).toHaveLength(0);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      await act(() => root.unmount());
    }
  });

  it("publishes motion with each text commit without waiting for another animation frame", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    const { callbacks } = installStreamingMotionTestDom();
    let root!: ReactTestRenderer;
    await act(() => {
      root = create(createElement(Fragment));
    });
    const snapshots: StreamingTextMotionSnapshot[] = [];
    const onSnapshot = (snapshot: StreamingTextMotionSnapshot) => snapshots.push(snapshot);

    try {
      for (const text of ["", "A", "AB", "ABC"]) {
        await act(() =>
          root.update(
            createElement(StreamingTextMotionHarness, { text, isStreaming: true, onSnapshot }),
          ),
        );
        expect(snapshots.at(-1)?.frames.at(-1)?.sourceEnd ?? 0).toBe(text.length);
        expect(callbacks.size).toBe(0);
      }
      expect(snapshots.at(-1)?.frames.map((frame) => frame.sourceStart)).toEqual([0, 1, 2]);
      await act(() => {
        vi.advanceTimersByTime(MAX_STREAMING_TEXT_MOTION_REVEAL_MS);
      });
      expect(snapshots.at(-1)?.frames).toHaveLength(3);
      expect(vi.getTimerCount()).toBe(0);
      await act(() =>
        root.update(
          createElement(StreamingTextMotionHarness, {
            text: "ABC",
            isStreaming: false,
            onSnapshot,
          }),
        ),
      );
      expect(snapshots.at(-1)?.frames).toHaveLength(0);
    } finally {
      await act(() => root.unmount());
    }
  });

  it("stops active work immediately when reduced motion is enabled", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { callbacks, setReducedMotion } = installStreamingMotionTestDom();
    let root!: ReactTestRenderer;
    await act(() => {
      root = create(createElement(Fragment));
    });
    try {
      await act(() =>
        root.update(createElement(StreamingTextMotionHarness, { text: "", isStreaming: true })),
      );
      await act(() =>
        root.update(createElement(StreamingTextMotionHarness, { text: "A", isStreaming: true })),
      );
      expect(callbacks.size).toBe(0);
      await act(() => setReducedMotion(true));
      expect(callbacks.size).toBe(0);
      expect(vi.getTimerCount()).toBe(0);
      await act(() =>
        root.update(createElement(StreamingTextMotionHarness, { text: "AB", isStreaming: true })),
      );
      expect(callbacks.size).toBe(0);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      await act(() => root.unmount());
    }
  });

  it("keeps a reveal sequence mounted until its final provider delta finishes", () => {
    const hydrated = advanceStreamingTextMotionCommit(null, {
      animateInitialStreamChunk: false,
      isStreaming: true,
      isVisible: true,
      nowMs: 0,
      streamId: "message-1",
      text: "",
    });
    const firstDelta = advanceStreamingTextMotionCommit(hydrated, {
      animateInitialStreamChunk: false,
      isStreaming: true,
      isVisible: true,
      nowMs: 100,
      streamId: "message-1",
      text: "A",
    });
    const secondDelta = advanceStreamingTextMotionCommit(firstDelta, {
      animateInitialStreamChunk: false,
      isStreaming: true,
      isVisible: true,
      nowMs: 150,
      streamId: "message-1",
      text: "AB",
    });

    expect(
      secondDelta.frames.map(({ generation, sourceStart, sourceEnd }) => ({
        generation,
        sourceStart,
        sourceEnd,
      })),
    ).toEqual([
      { generation: 1, sourceStart: 0, sourceEnd: 1 },
      { generation: 2, sourceStart: 1, sourceEnd: 2 },
    ]);

    const afterFirstDeadline = clearCompletedStreamingTextMotionSequence(secondDelta, 461);
    expect(afterFirstDeadline).toBe(secondDelta);
    expect(afterFirstDeadline.frames.map(({ generation }) => generation)).toEqual([1, 2]);

    const afterFinalDeadline = clearCompletedStreamingTextMotionSequence(secondDelta, 511);
    expect(afterFinalDeadline.frames).toHaveLength(0);
  });

  it("bounds queued reveals when switching from half to double speed mid-stream", () => {
    const input = {
      animateInitialStreamChunk: true,
      isStreaming: true,
      isVisible: true,
      streamId: "message-1",
      text: "a".repeat(80),
      nowMs: 100,
    };
    const slow = advanceStreamingTextMotionCommit(null, { ...input, speed: 0.5 });
    const slowFrame = slow.frames[0]!;
    expect(slowFrame.staggerWindowMs).toBeGreaterThan(MAX_STREAMING_TEXT_MOTION_REVEAL_MS);
    const nowMs = input.nowMs + 10;
    const fast = advanceStreamingTextMotionCommit(slow, {
      ...input,
      speed: 2,
      text: input.text + "next",
      nowMs,
    });
    const next = fast.frames[1]!;
    expect(next.durationMs).toBeGreaterThan(0);
    expect(next.startedAtMs + next.revealDeadlineMs - nowMs).toBeLessThanOrEqual(
      MAX_STREAMING_TEXT_MOTION_REVEAL_MS / 2,
    );
    expect(fast.frames[0]).toBe(slowFrame);
  });

  it("supersedes unfinished motion when a later delta completes its grapheme", () => {
    const hydrated = advanceStreamingTextMotionCommit(null, {
      animateInitialStreamChunk: false,
      isStreaming: true,
      isVisible: true,
      nowMs: 0,
      streamId: "message-1",
      text: "",
    });
    const baseCharacter = advanceStreamingTextMotionCommit(hydrated, {
      animateInitialStreamChunk: false,
      isStreaming: true,
      isVisible: true,
      nowMs: 100,
      streamId: "message-1",
      text: "e",
    });
    const combinedCharacter = advanceStreamingTextMotionCommit(baseCharacter, {
      animateInitialStreamChunk: false,
      isStreaming: true,
      isVisible: true,
      nowMs: 120,
      streamId: "message-1",
      text: "e\u0301",
    });

    expect(
      combinedCharacter.frames.map(({ generation, graphemeCount, sourceStart, sourceEnd }) => ({
        generation,
        graphemeCount,
        sourceStart,
        sourceEnd,
      })),
    ).toEqual([{ generation: 2, graphemeCount: 1, sourceStart: 0, sourceEnd: 2 }]);
  });

  it("keeps the newest frame when rapid batches exceed the 512-grapheme active budget", () => {
    const hydrated = advanceStreamingTextMotionCommit(null, {
      animateInitialStreamChunk: false,
      isStreaming: true,
      isVisible: true,
      nowMs: 0,
      streamId: "message-1",
      text: "",
    });
    const firstBatch = advanceStreamingTextMotionCommit(hydrated, {
      animateInitialStreamChunk: false,
      isStreaming: true,
      isVisible: true,
      nowMs: 100,
      streamId: "message-1",
      text: "a".repeat(400),
    });
    const secondBatch = advanceStreamingTextMotionCommit(firstBatch, {
      animateInitialStreamChunk: false,
      isStreaming: true,
      isVisible: true,
      nowMs: 101,
      streamId: "message-1",
      text: `${"a".repeat(400)}${"b".repeat(200)}`,
    });

    expect(
      secondBatch.frames.map(({ generation, sourceStart, sourceEnd }) => ({
        generation,
        sourceStart,
        sourceEnd,
      })),
    ).toEqual([{ generation: 2, sourceStart: 400, sourceEnd: 600 }]);
    expect(secondBatch.generation).toBe(2);
    expect(secondBatch.text).toBe(`${"a".repeat(400)}${"b".repeat(200)}`);
    expect(
      secondBatch.frames.reduce((total, frame) => total + frame.graphemeCount, 0),
    ).toBeLessThanOrEqual(512);
  });

  it("animates completed buffered initial text only when explicitly approved", () => {
    const hydrated = advanceStreamingTextMotionCommit(null, {
      animateInitialStreamChunk: false,
      isStreaming: false,
      isVisible: true,
      nowMs: 100,
      streamId: "message-1",
      text: "Buffered",
    });
    const approved = advanceStreamingTextMotionCommit(null, {
      animateInitialStreamChunk: true,
      isStreaming: false,
      isVisible: true,
      nowMs: 100,
      streamId: "message-2",
      text: "Buffered",
    });

    expect(hydrated.frames).toHaveLength(0);
    expect(approved.frames[0]).toMatchObject({
      graphemeCount: 8,
      sourceEnd: 8,
      sourceStart: 0,
    });
  });

  it("shortens each fade while staggering larger initial batches", () => {
    const oneGrapheme = advanceStreamingTextMotionCommit(null, {
      animateInitialStreamChunk: true,
      isStreaming: true,
      isVisible: true,
      nowMs: 100,
      streamId: "message-1",
      text: "A",
    });
    const manyGraphemes = advanceStreamingTextMotionCommit(null, {
      animateInitialStreamChunk: true,
      isStreaming: true,
      isVisible: true,
      nowMs: 100,
      streamId: "message-2",
      text: "A".repeat(32),
    });

    expect(oneGrapheme.frames[0]?.durationMs).toBe(360);
    expect(manyGraphemes.frames[0]?.durationMs).toBeLessThan(360);
    expect(manyGraphemes.frames[0]?.staggerWindowMs).toBeGreaterThan(0);
    expect(manyGraphemes.frames[0]?.revealDeadlineMs).toBeLessThanOrEqual(
      MAX_STREAMING_TEXT_MOTION_REVEAL_MS,
    );
  });

  it("does not consume another generation when Strict Mode replays the same commit", () => {
    const first = advanceStreamingTextMotionCommit(null, {
      animateInitialStreamChunk: true,
      isStreaming: true,
      isVisible: true,
      nowMs: 100,
      streamId: "message-1",
      text: "A",
    });

    const replay = advanceStreamingTextMotionCommit(first, {
      animateInitialStreamChunk: true,
      isStreaming: true,
      isVisible: true,
      nowMs: 101,
      streamId: "message-1",
      text: "A",
    });

    expect(replay).toBe(first);
    expect(replay.generation).toBe(1);
  });

  it("samples elapsed append speed and applies EWMA to the next batch", () => {
    const hydrated = advanceStreamingTextMotionCommit(null, {
      animateInitialStreamChunk: false,
      isStreaming: true,
      isVisible: true,
      nowMs: 100,
      streamId: "message-1",
      text: "A",
    });

    const appended = advanceStreamingTextMotionCommit(hydrated, {
      animateInitialStreamChunk: false,
      isStreaming: true,
      isVisible: true,
      nowMs: 200,
      streamId: "message-1",
      text: "ABCDEFGHI",
    });
    const smoothed = advanceStreamingTextMotionCommit(appended, {
      animateInitialStreamChunk: false,
      isStreaming: true,
      isVisible: true,
      nowMs: 300,
      streamId: "message-1",
      text: `ABCDEFGHI${"x".repeat(18)}`,
    });

    expect(appended.generation).toBe(1);
    expect(appended.frames.at(-1)?.smoothedRate).toBe(80);
    expect(appended.frames.at(-1)?.sourceStart).toBe(1);
    expect(smoothed.generation).toBe(2);
    expect(smoothed.frames.at(-1)?.smoothedRate).toBeGreaterThan(80);
    expect(smoothed.frames.at(-1)?.smoothedRate).toBeLessThan(180);
    expect(smoothed.frames.at(-1)?.durationMs).toBeLessThan(appended.frames.at(-1)!.durationMs);
  });

  it("clears and resets rate on replacement, completion, hiding, and stream changes", () => {
    const active = advanceStreamingTextMotionCommit(null, {
      animateInitialStreamChunk: true,
      isStreaming: true,
      isVisible: true,
      nowMs: 100,
      streamId: "message-1",
      text: "abc",
    });
    const replaced = advanceStreamingTextMotionCommit(active, {
      animateInitialStreamChunk: false,
      isStreaming: true,
      isVisible: true,
      nowMs: 200,
      streamId: "message-1",
      text: "abd",
    });
    const completed = advanceStreamingTextMotionCommit(active, {
      animateInitialStreamChunk: false,
      isStreaming: false,
      isVisible: true,
      nowMs: 100 + MAX_STREAMING_TEXT_MOTION_REVEAL_MS,
      streamId: "message-1",
      text: "abc",
    });
    const hidden = advanceStreamingTextMotionCommit(active, {
      animateInitialStreamChunk: false,
      isStreaming: true,
      isVisible: false,
      nowMs: 200,
      streamId: "message-1",
      text: "abcd",
    });
    const changedStream = advanceStreamingTextMotionCommit(active, {
      animateInitialStreamChunk: false,
      isStreaming: true,
      isVisible: true,
      nowMs: 200,
      streamId: "message-2",
      text: "historical",
    });

    for (const state of [replaced, completed, hidden, changedStream]) {
      expect(state.frames).toHaveLength(0);
      expect(state.smoothedRate).toBeUndefined();
    }
  });

  it("preserves active frames before their reveal deadline", () => {
    const active = advanceStreamingTextMotionCommit(null, {
      animateInitialStreamChunk: true,
      isStreaming: true,
      isVisible: true,
      nowMs: 100,
      streamId: "message-1",
      text: "abc",
    });

    expect(clearCompletedStreamingTextMotionSequence(active, 224)).toBe(active);
  });
});
