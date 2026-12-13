import { describe, expect, it, vi } from "vite-plus/test";
import {
  markdownNativeTaskOffsets,
  markdownTaskMarkerOffset,
} from "@t3tools/shared/markdownTaskList";
import { markdownActionBlocks, markdownFragmentTaskPress } from "./markdownActionBlocks";

describe("Markdown block actions", () => {
  it("copies table values as CSV with escaped delimiters and rendered link labels", () => {
    const markdown =
      'Before\n\n| Name | Value |\n| --- | --- |\n| **a,b** | say "hello" |\n| [link](https://example.com) | `a\\|b` |\n\nAfter';
    const [table] = markdownActionBlocks(markdown);
    expect(table?.kind).toBe("table");
    expect(table?.kind === "table" && table.csv).toBe(
      'Name,Value\r\n"a,b","say ""hello"""\r\nlink,a|b',
    );
    expect(markdown.slice(table!.start, table!.end)).toBe(table!.markdown);
    const [multiline] = markdownActionBlocks("| Name |\n| --- |\n| first<br>second |");
    expect(multiline?.kind === "table" && multiline.csv).toBe('Name\r\n"first\nsecond"');
  });

  it("offers terminal actions only for complete shell fences without hidden controls", () => {
    const runnable = (markdown: string) =>
      markdownActionBlocks(markdown).some((block) => block.kind === "code" && block.runnable);
    expect(runnable("```bash\necho ok\n```")).toBe(true);
    expect(runnable("~~~sh\necho ok\n~~~")).toBe(true);
    expect(runnable("```bash\necho incomplete")).toBe(false);
    expect(runnable("```ts\nconsole.log(1)\n```")).toBe(false);
    expect(runnable(["```sh", "echo \\", "```"].join("\n"))).toBe(false);
    expect(runnable("```sh\necho \u202Ehidden\n```")).toBe(false);
  });

  it("preserves native task indices when a table action separates identical task labels", () => {
    const markdown = "- [ ] Review 😀\n\n| Data |\n| --- |\n| 42 |\n\n- [ ] Review 😀";
    const [table] = markdownActionBlocks(markdown);
    expect(table?.kind).toBe("table");
    const taskOffsets = markdownNativeTaskOffsets(markdown);
    const onPress = vi.fn();
    const first = markdownFragmentTaskPress(taskOffsets, 0, onPress);
    expect(first).toBe(onPress);
    const second = markdownFragmentTaskPress(taskOffsets, table!.end, onPress);
    second?.({ index: 0, checked: true, text: "Review 😀" });
    expect(onPress).toHaveBeenCalledExactlyOnceWith({ index: 1, checked: true, text: "Review 😀" });
    expect(markdownTaskMarkerOffset(markdown, 1, "Review 😀", true)).toBe(
      markdown.lastIndexOf("[ ]"),
    );
  });
});
