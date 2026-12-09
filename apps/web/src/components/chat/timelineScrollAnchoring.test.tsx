import { MessageId, RunId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";
import { observeTimelineRun, resolveDisclosureScrollDelta } from "./timelineScrollAnchoring";

describe("expanded disclosure reveal", () => {
  it("reveals content above the composer while keeping its control in view", () => {
    const viewport = { viewportTop: 0, viewportBottom: 600, bottomInset: 180 };
    expect(resolveDisclosureScrollDelta({ ...viewport, contentBottom: 450, controlTop: 500 })).toBe(
      46,
    );
    expect(
      resolveDisclosureScrollDelta({ ...viewport, contentBottom: 1000, controlTop: 100 }),
    ).toBe(76);
    expect(resolveDisclosureScrollDelta({ ...viewport, contentBottom: 1000, controlTop: 12 })).toBe(
      0,
    );
    expect(resolveDisclosureScrollDelta({ ...viewport, contentBottom: 300, controlTop: 100 })).toBe(
      0,
    );
  });
});

describe("observeTimelineRun", () => {
  const existing = {
    threadKey: "environment:thread",
    hydrated: true,
    runId: RunId.make("existing-run"),
    queued: false,
    messageId: MessageId.make("existing-message"),
  };
  const next = {
    ...existing,
    runId: RunId.make("new-run"),
    messageId: MessageId.make("new-message"),
  };

  it("does not mistake delayed hydration for a newly started turn", () => {
    const loading = { ...existing, hydrated: false, runId: null, messageId: null };
    const opened = observeTimelineRun(null, loading);
    const stillLoading = observeTimelineRun(opened.observation, loading);
    const hydrated = observeTimelineRun(stillLoading.observation, existing);
    expect(hydrated.anchorMessageId).toBeNull();
    expect(observeTimelineRun(hydrated.observation, next).anchorMessageId).toBe(next.messageId);
  });

  it("waits for a new run's user message and frames it only once", () => {
    const opened = observeTimelineRun(null, existing);
    const waiting = observeTimelineRun(opened.observation, { ...next, messageId: null });
    expect(waiting.anchorMessageId).toBeNull();
    const ready = observeTimelineRun(waiting.observation, next);
    expect(ready.anchorMessageId).toBe(next.messageId);
    expect(observeTimelineRun(ready.observation, next).anchorMessageId).toBeNull();
  });

  it("waits for a queued run to start before framing it", () => {
    const opened = observeTimelineRun(null, { ...existing, queued: true });
    expect(opened.anchorMessageId).toBeNull();
    expect(observeTimelineRun(opened.observation, existing).anchorMessageId).toBe(
      existing.messageId,
    );
  });
});
