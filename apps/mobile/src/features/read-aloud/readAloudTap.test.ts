import { expect, it } from "vite-plus/test";
import { readAloudShownText } from "@t3tools/shared/read-aloud";
import {
  readAloudFragmentSourceRange,
  readAloudSelectionSource,
  readAloudTapSource,
} from "./readAloudTap";
import { markdownActionBlocks } from "../../native/markdownActionBlocks";

const markdown = "Intro **here**.\n\n> Quoted text.\n\nIntro here.";
const blocks = ["Intro here.\nQuoted text.", "Intro here."];
const text = blocks.join("\n");
const shown = {
  text,
  blocks: [
    { start: 0, end: blocks[0]!.length, kind: "text" as const },
    { start: blocks[0]!.length + 1, end: text.length, kind: "text" as const },
  ],
};

it("finds the markdown a tap on a rendered block or quote reads from", () => {
  // The same words in a later block keep their own place.
  expect(readAloudTapSource(markdown, shown, { text: "Intro here.", index: 6 })).toEqual({
    from: markdown.lastIndexOf("here"),
    word: true,
  });
  expect(readAloudTapSource(markdown, shown, { text: blocks[0]!, index: 1 })).toEqual({
    from: 0,
    word: true,
  });
  // A quote reports only its own text.
  expect(readAloudTapSource(markdown, shown, { text: "Quoted text.", index: 7 })).toEqual({
    from: markdown.indexOf("text."),
    word: true,
  });
  expect(readAloudTapSource(markdown, shown, { text: "Not shown", index: 0 })).toBeNull();
});

it("finds the markdown a selection reads from, in the block it was made in", () => {
  expect(readAloudSelectionSource(markdown, shown, { text: "here.", start: 6 })).toBe(
    markdown.indexOf("here"),
  );
  // The second block reports the same text at the same place, and its own block wins there.
  const second = { ...shown, blocks: [shown.blocks[1]!] };
  expect(readAloudSelectionSource(markdown, second, { text: "here.", start: 6 })).toBe(
    markdown.lastIndexOf("here"),
  );
  expect(readAloudSelectionSource(markdown, shown, { text: "", start: 0 })).toBeNull();
});

it("highlights and seeks within the actual fragment after a visualization instead of repeated earlier text", () => {
  const prose = "Same words here.";
  const source = `😀 ${prose}\n\n\`\`\`mermaid\ngraph TD;A-->B\n\`\`\`\n\n${prose}`;
  const [diagram] = markdownActionBlocks(source);
  expect(diagram?.kind).toBe("code");
  const firstRange = readAloudFragmentSourceRange(source, source, {
    start: 0,
    end: diagram!.start,
  });
  const secondRange = readAloudFragmentSourceRange(source, source, {
    start: diagram!.end,
    end: source.length,
  });
  const definitions = "[ref]: https://example.com\n\n";
  const rendered = definitions + source;
  expect(
    readAloudFragmentSourceRange(source, rendered, {
      start: definitions.length + diagram!.end,
      end: rendered.length,
    }),
  ).toEqual(secondRange);
  const start = source.lastIndexOf(prose);
  const position = {
    block: { start, end: source.length, first: null, last: null },
    word: { start: start + 5, end: start + 10, cue: null },
  };
  expect(readAloudShownText(source, prose, { sourceRange: firstRange })(position)).toEqual({
    block: null,
    word: null,
  });
  expect(readAloudShownText(source, prose, { sourceRange: secondRange })(position)).toEqual({
    block: { start: 0, end: prose.length },
    word: { start: 5, end: 10 },
  });
  const localShown = {
    text: prose,
    blocks: [{ start: 0, end: prose.length, kind: "text" as const }],
  };
  expect(
    readAloudTapSource(source, localShown, { text: prose, index: 5 }, { sourceRange: secondRange }),
  ).toEqual({ from: start + 5, word: true });
  expect(
    readAloudSelectionSource(
      source,
      localShown,
      { text: "words", start: 5 },
      { sourceRange: secondRange },
    ),
  ).toBe(start + 5);
});
