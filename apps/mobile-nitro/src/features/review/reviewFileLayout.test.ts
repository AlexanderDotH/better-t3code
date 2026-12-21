import { expect, it } from "vite-plus/test";

import type { NativeReviewDiffData } from "./nativeReviewDiffAdapter.ts";
import type { NativeReviewDiffRow } from "./nativeReviewDiffTypes.ts";
import { projectReviewFiles, splitReviewCells } from "./reviewFileLayout.ts";

it("keeps inline comments with the paired source lines and never pairs across hunks", () => {
  const cells = splitReviewCells([
    { kind: "line", id: "a", change: "delete" },
    { kind: "comment", id: "note" },
    { kind: "line", id: "b", change: "delete" },
    { kind: "line", id: "c", change: "add" },
    { kind: "hunk", id: "h" },
    { kind: "line", id: "d", change: "add" },
    { kind: "line", id: "e", change: "context" },
  ]);
  expect(cells.map(({ id, splitCell }) => [id, splitCell])).toEqual([
    ["a", "pairLeft"],
    ["c", "pairRight"],
    ["note", undefined],
    ["b", "left"],
    ["h", undefined],
    ["d", "right"],
    ["e", "both"],
  ]);
});

it("filters viewed files before grouping and keeps hidden group members out of navigation", () => {
  const files = ["one/a.ts", "two/b.ts", "one/c.ts", "two/d.ts"].map((path) => ({
    id: path,
    path,
    language: "typescript",
    additions: 1,
    deletions: 0,
  }));
  const data: NativeReviewDiffData = {
    files,
    rows: files.flatMap<NativeReviewDiffRow>((file) => [
      { kind: "file", id: file.id + ":header", fileId: file.id, filePath: file.path },
      { kind: "line", id: file.id + ":line", fileId: file.id, change: "add" },
    ]),
    additions: 4,
    deletions: 0,
    commentTargetsByRowId: new Map(),
    rowIdByCommentLineId: new Map(),
  };
  const input = {
    data,
    scope: "review",
    repositories: [],
    hidden: new Set(["two/b.ts"]),
    folded: new Set<string>(),
    split: true,
  };
  const grouped = projectReviewFiles(input);
  expect(grouped.ids).toEqual(["one/a.ts", "one/c.ts", "two/d.ts"]);
  const firstFolder = grouped.data.rows[0]!;
  expect(firstFolder).toMatchObject({ isFolder: true, filePath: "one", splitCell: "header" });
  const folded = projectReviewFiles({ ...input, folded: new Set([firstFolder.id]) });
  expect(folded.ids).toEqual(["two/d.ts"]);
  expect(folded.data.rows.filter((row) => row.kind === "line").map((row) => row.id)).toEqual([
    "two/d.ts:line",
  ]);
  expect(data.rows).toHaveLength(8);
});
