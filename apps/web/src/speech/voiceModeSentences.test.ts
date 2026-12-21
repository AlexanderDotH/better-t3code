import { describe, expect, it } from "vite-plus/test";

import {
  INITIAL_PAUSE_DETECTOR,
  isVoiceModeStopWord,
  stepPauseDetector,
  type PauseDetectorEvent,
} from "./voiceModeSentences";

function run(levels: ReadonlyArray<number>, pauseMs: number) {
  let state = INITIAL_PAUSE_DETECTOR;
  const events: Array<[number, PauseDetectorEvent]> = [];
  levels.forEach((level, index) => {
    const step = stepPauseDetector(state, level, pauseMs);
    state = step.state;
    if (step.event) events.push([index, step.event]);
  });
  return events;
}

const repeat = (level: number, ticks: number) => Array<number>(ticks).fill(level);

describe("stepPauseDetector", () => {
  it("ends a sentence after the configured pause and ignores dips and short noises", () => {
    const levels = [
      ...repeat(0.01, 10),
      // A single loud tick is noise, not speech.
      0.2,
      ...repeat(0.01, 5),
      ...repeat(0.3, 10),
      // A dip between the two thresholds keeps the sentence going.
      ...repeat(0.04, 30),
      ...repeat(0.3, 5),
      // A short breath is shorter than the pause.
      ...repeat(0.01, 10),
      ...repeat(0.3, 5),
      ...repeat(0.01, 20),
      // A cough: loud long enough to start, too short to send.
      ...repeat(0.3, 3),
      ...repeat(0.01, 20),
    ];
    expect(run(levels, 1_000)).toEqual([
      [17, "start"],
      [95, "end"],
      [97, "start"],
      [118, "discard"],
    ]);
  });

  it("follows a shorter pause setting", () => {
    expect(run([...repeat(0.3, 10), ...repeat(0.01, 8)], 400)).toEqual([
      [1, "start"],
      [17, "end"],
    ]);
  });
});

describe("isVoiceModeStopWord", () => {
  it.each([
    ["Stop.", true],
    ["  stopp!  ", true],
    ["STOP", true],
    ["Stopp, mach das anders", false],
    ["stop the build", false],
    ["", false],
  ])("%j -> %s", (text, expected) => {
    expect(isVoiceModeStopWord(text)).toBe(expected);
  });
});
