import { describe, expect, it } from "vite-plus/test";

import { advanceLiveTranscript, EMPTY_LIVE_TRANSCRIPT } from "./liveTranscript";

/** The words marked as revised after the last of several live versions. */
function revisions(...versions: string[]) {
  let state = EMPTY_LIVE_TRANSCRIPT;
  for (const version of versions) state = advanceLiveTranscript(state, version);
  expect(state.words.map((word) => word.lead + word.text).join("")).toBe(versions.at(-1));
  return state.words.filter((word) => word.revised).map((word) => word.text);
}

describe("advanceLiveTranscript", () => {
  it.each([
    ["new words at the end", ["open the", "open the settings page"], []],
    ["a last word that is still being completed", ["open the set", "open the settings page"], []],
    ["a corrected word", ["open the sittings page", "open the settings page now"], ["settings"]],
    ["a corrected last word", ["open the sittings", "open the settings page"], ["settings"]],
    ["words put in between", ["open page", "open the settings page"], ["the", "settings"]],
    ["punctuation and capitals", ["hello is it on", "Hello, is it on?"], ["Hello", ","]],
    ["a removed word", ["open the the page", "open the page"], []],
    ["languages without spaces", ["今日は良い", "今日は良い天気"], []],
  ] as const)("marks only what changed: %s", (_, versions, expected) => {
    expect(revisions(...versions)).toEqual(expected);
  });

  it("keeps the identity of untouched words, so a highlight plays only once", () => {
    const first = advanceLiveTranscript(EMPTY_LIVE_TRANSCRIPT, "open the sittings page");
    const revised = advanceLiveTranscript(first, "open the settings page");
    const grown = advanceLiveTranscript(revised, "open the settings page in the app");
    expect(grown.words.slice(0, 4)).toEqual(revised.words);
    expect(revised.words.map((word) => word.id)).toEqual([0, 1, 4, 3]);
  });
});
