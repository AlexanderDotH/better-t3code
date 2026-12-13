import { describe, expect, it } from "vite-plus/test";

import {
  reduceSuperKeyTap,
  SUPER_KEY_IDLE,
  SUPER_KEY_TAP_MAX_MS,
  type SuperKeyTapEvent,
} from "./threadSearchSuperKey";

const down = (key: string, at: number, options: Partial<SuperKeyTapEvent> = {}) =>
  ({
    type: "keydown",
    key,
    at,
    composing: false,
    shiftKey: false,
    altKey: false,
    ...options,
  }) as SuperKeyTapEvent;
const up = (key: string, at: number): SuperKeyTapEvent => ({ type: "keyup", key, at });

function taps(events: ReadonlyArray<SuperKeyTapEvent>): number {
  let state = SUPER_KEY_IDLE;
  let fired = 0;
  for (const event of events) {
    const next = reduceSuperKeyTap(state, event);
    state = next.state;
    if (next.fire) fired += 1;
  }
  return fired;
}

describe("reduceSuperKeyTap", () => {
  it("fires once when both modifiers are tapped together, in either order", () => {
    expect(taps([down("Meta", 0), down("Control", 40), up("Meta", 120), up("Control", 150)])).toBe(
      1,
    );
    expect(taps([down("Control", 0), down("Meta", 10), up("Control", 90), up("Meta", 100)])).toBe(
      1,
    );
  });

  it("ignores one modifier alone, a long hold, a chord, a click, a blur and composition", () => {
    expect(taps([down("Meta", 0), up("Meta", 80)])).toBe(0);
    expect(
      taps([
        down("Meta", 0),
        down("Control", 50),
        up("Meta", SUPER_KEY_TAP_MAX_MS + 1),
        up("Control", SUPER_KEY_TAP_MAX_MS + 2),
      ]),
    ).toBe(0);
    expect(
      taps([
        down("Meta", 0),
        down("Control", 20),
        down("f", 60),
        up("Control", 100),
        up("Meta", 110),
      ]),
    ).toBe(0);
    expect(
      taps([
        down("Meta", 0),
        down("Control", 20),
        down(" ", 60),
        up("Control", 100),
        up("Meta", 110),
      ]),
    ).toBe(0);
    expect(
      taps([
        down("Meta", 0),
        down("Control", 20, { shiftKey: true }),
        up("Control", 80),
        up("Meta", 90),
      ]),
    ).toBe(0);
    expect(
      taps([
        down("Meta", 0),
        down("Control", 20),
        { type: "interrupt" },
        up("Control", 80),
        up("Meta", 90),
      ]),
    ).toBe(0);
    expect(
      taps([
        down("Meta", 0),
        down("Control", 20, { composing: true }),
        up("Control", 80),
        up("Meta", 90),
      ]),
    ).toBe(0);
  });

  it("starts over after a spoiled hold, so the next clean tap fires", () => {
    expect(
      taps([
        down("Meta", 0),
        down("Control", 20),
        down("q", 40),
        up("Control", 60),
        up("Meta", 70),
        down("Meta", 1000),
        down("Control", 1010),
        up("Meta", 1100),
        up("Control", 1110),
      ]),
    ).toBe(1);
  });
});
