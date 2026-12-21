import { describe, expect, it } from "vite-plus/test";

import {
  VOICE_ORB_FRAME_INTERVAL_MS,
  VOICE_ORB_IDLE_FRAME_INTERVAL_MS,
  VOICE_ORB_LEVEL_THRESHOLD,
  VOICE_ORB_TRANSITION_MS,
  voiceOrbEnvelopes,
  voiceOrbFrameDue,
  voiceOrbFrameInterval,
} from "./voiceOrbShader";

const settled = VOICE_ORB_TRANSITION_MS + 1;

describe("voice orb frame scheduler", () => {
  it("drifts at the idle rate in silence and holds still while muted or failed", () => {
    for (const visual of ["ready", "working", "starting", "sending"] as const) {
      expect(
        voiceOrbFrameInterval({
          visual,
          level: 0,
          sinceTransitionMs: settled,
          reducedMotion: false,
        }),
      ).toBe(VOICE_ORB_IDLE_FRAME_INTERVAL_MS);
    }
    for (const visual of ["muted", "error"] as const) {
      expect(
        voiceOrbFrameInterval({
          visual,
          level: 0,
          sinceTransitionMs: settled,
          reducedMotion: false,
        }),
      ).toBeNull();
    }
  });

  it("draws at the full rate while speech is heard or the level is above the threshold", () => {
    expect(
      voiceOrbFrameInterval({
        visual: "hearing",
        level: 0,
        sinceTransitionMs: settled,
        reducedMotion: false,
      }),
    ).toBe(VOICE_ORB_FRAME_INTERVAL_MS);
    const loud = VOICE_ORB_LEVEL_THRESHOLD + 0.01;
    expect(
      voiceOrbFrameInterval({
        visual: "ready",
        level: loud,
        sinceTransitionMs: settled,
        reducedMotion: false,
      }),
    ).toBe(VOICE_ORB_FRAME_INTERVAL_MS);
    expect(
      voiceOrbFrameInterval({
        visual: "muted",
        level: loud,
        sinceTransitionMs: settled,
        reducedMotion: false,
      }),
    ).toBeNull();
  });

  it("plays a state change for a finite time, and nothing at all with reduced motion", () => {
    const fresh = { visual: "muted" as const, level: 0, sinceTransitionMs: 0 };
    expect(voiceOrbFrameInterval({ ...fresh, reducedMotion: false })).toBe(
      VOICE_ORB_FRAME_INTERVAL_MS,
    );
    expect(voiceOrbFrameInterval({ ...fresh, reducedMotion: true })).toBeNull();
    for (const visual of ["ready", "hearing"] as const) {
      expect(
        voiceOrbFrameInterval({
          visual,
          level: 1,
          sinceTransitionMs: settled,
          reducedMotion: true,
        }),
      ).toBeNull();
    }
    for (const visual of ["working", "sending"] as const) {
      expect(voiceOrbEnvelopes({ visual, sinceTransitionMs: settled })).toEqual({
        pulse: 0,
        ring: 0,
        shimmer: 0,
      });
    }
  });

  it("caps drawing at 30 frames per second, and at 20 at rest", () => {
    const drawnPerSecond = (intervalMs: number) => {
      let last: number | null = null;
      let drawn = 0;
      // One second of 120 Hz animation frames.
      for (let now = 0; now < 1000; now += 1000 / 120) {
        if (!voiceOrbFrameDue(now, last, intervalMs)) continue;
        drawn += 1;
        last = now;
      }
      return drawn;
    };
    expect(drawnPerSecond(VOICE_ORB_FRAME_INTERVAL_MS)).toBeLessThanOrEqual(30);
    expect(drawnPerSecond(VOICE_ORB_FRAME_INTERVAL_MS)).toBeGreaterThanOrEqual(29);
    expect(drawnPerSecond(VOICE_ORB_IDLE_FRAME_INTERVAL_MS)).toBeLessThanOrEqual(20);
    expect(drawnPerSecond(VOICE_ORB_IDLE_FRAME_INTERVAL_MS)).toBeGreaterThanOrEqual(19);
  });
});
