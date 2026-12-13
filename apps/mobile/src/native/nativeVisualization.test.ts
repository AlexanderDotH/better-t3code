import { markdownCodeBlocks } from "./markdownCodeBlocks";
import { markdownActionBlocks } from "./markdownActionBlocks";
import { describe, expect, it } from "vite-plus/test";
import { isClosedNativeVisualization } from "./nativeVisualization";

const encode = (value: string) => new TextEncoder().encode(value);

describe("native visualization fences", () => {
  it("uses MD4C byte offsets and includes its excluded closing line", () => {
    // These offsets come from the bundled MD4C parser, including a multibyte prefix.
    const source = encode("ü😀\n```mermaid\ngraph TD;A-->B\n```\n");
    expect(isClosedNativeVisualization(source, { beg: 7, end: 32 })).toBe(true);
    const parsed = markdownCodeBlocks(new TextDecoder().decode(source));
    expect(parsed[0]?.request.code).toBe("graph TD;A-->B");
    expect(parsed[0] && isClosedNativeVisualization(source, parsed[0].request)).toBe(true);
  });

  it("keeps an unfinished block as code even if another matching block is complete", () => {
    const complete = "```mermaid\ngraph TD;A-->B\n```\n";
    const incomplete = "```mermaid\ngraph TD;A-->B";
    const source = encode(complete + incomplete);
    expect(
      isClosedNativeVisualization(source, { beg: encode(complete).length, end: source.length }),
    ).toBe(false);
    expect(isClosedNativeVisualization(source, {})).toBe(false);
    const parsed = markdownCodeBlocks(complete + incomplete);
    expect(parsed.map((block) => isClosedNativeVisualization(source, block.request))).toEqual([
      true,
      false,
    ]);
  });

  it("renders a closed action block before an adjacent fence with a different delimiter", () => {
    const markdown = "ü😀\n```mermaid\ngraph TD;A-->B\n```\n~~~\ncode\n~~~";
    const [first] = markdownActionBlocks(markdown);
    expect(first?.kind).toBe("code");
    expect(
      first?.kind === "code" && isClosedNativeVisualization(encode(markdown), first.request),
    ).toBe(true);
  });

  it("requires the opening fence character and length, including CRLF and quoted blocks", () => {
    for (const [opening, closing, expected] of [
      ["~~~~mermaid", "~~~", false],
      ["~~~mermaid", "```", false],
      ["~~~mermaid", "~~~~", true],
      ["```mermaid", "> ```", true],
    ] as const) {
      const content = `${opening}\r\ngraph TD;A-->B`;
      expect(
        isClosedNativeVisualization(encode(`${content}\r\n${closing}\r\n`), {
          beg: 0,
          end: encode(content).length,
        }),
      ).toBe(expected);
    }
  });
});
