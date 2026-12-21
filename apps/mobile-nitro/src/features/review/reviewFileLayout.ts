import { groupReviewFiles, reviewFileParts } from "@t3tools/client-runtime/mobile-review-files";
import type { NativeReviewDiffData } from "./nativeReviewDiffAdapter.ts";
import type { NativeReviewDiffFile, NativeReviewDiffRow } from "./nativeReviewDiffTypes.ts";
import type { ReviewRepositoryGroup } from "./reviewModel.ts";

// Keep source IDs and comment anchors intact. Only the two native draw surfaces share row height.
export function splitReviewCells(rows: readonly NativeReviewDiffRow[]) {
  const result: NativeReviewDiffRow[] = [];
  for (let i = 0; i < rows.length;) {
    const row = rows[i]!;
    if (row.kind !== "line" || row.change === "context" || !row.change) {
      result.push(row.kind === "line" ? { ...row, splitCell: "both" } : row);
      i++;
      continue;
    }
    const removed: NativeReviewDiffRow[] = [];
    const added: NativeReviewDiffRow[] = [];
    const comments = new Map<string, NativeReviewDiffRow[]>();
    while (i < rows.length) {
      const current = rows[i]!;
      if (current.kind !== "line" || current.fileId !== row.fileId) break;
      if (current.change === "delete" && added.length === 0) removed.push(current);
      else if (current.change === "add") added.push(current);
      else break;
      i++;
      while (rows[i]?.kind === "comment") {
        const notes = comments.get(current.id) ?? [];
        notes.push(rows[i++]!);
        comments.set(current.id, notes);
      }
    }
    for (let index = 0; index < Math.max(removed.length, added.length); index++) {
      const left = removed[index];
      const right = added[index];
      if (left) result.push({ ...left, splitCell: right ? "pairLeft" : "left" });
      if (right) result.push({ ...right, splitCell: left ? "pairRight" : "right" });
      if (left) for (const note of comments.get(left.id) ?? []) result.push(note);
      if (right) for (const note of comments.get(right.id) ?? []) result.push(note);
    }
  }
  return result;
}

export function projectReviewFiles(input: {
  readonly data: NativeReviewDiffData;
  readonly scope: string;
  readonly repositories: readonly ReviewRepositoryGroup[];
  readonly hidden: ReadonlySet<string>;
  readonly folded: ReadonlySet<string>;
  readonly split: boolean;
}) {
  const { data, scope, repositories, hidden, folded, split } = input;
  const rowsByFile = new Map<string, NativeReviewDiffRow[]>();
  for (const row of data.rows) {
    if (!row.fileId || hidden.has(row.fileId)) continue;
    const entries = rowsByFile.get(row.fileId) ?? [];
    entries.push(row);
    rowsByFile.set(row.fileId, entries);
  }
  const visible = data.files.filter((file) => !hidden.has(file.id));
  const byFolder = groupReviewFiles(visible, (file) => file.path);
  const groups = byFolder.map(({ folder, files }) => {
    let owner: ReviewRepositoryGroup | undefined;
    for (const repo of repositories) {
      if (
        repo.relativePath &&
        folder !== repo.relativePath &&
        !folder.startsWith(repo.relativePath + "/")
      )
        continue;
      if (!owner || repo.relativePath.length > owner.relativePath.length) owner = repo;
    }
    const title = owner
      ? [owner.name, folder.slice(owner.relativePath.length).replace(/^\//, "")]
          .filter(Boolean)
          .join(" / ")
      : folder || ".";
    const id = JSON.stringify(["folder", scope, folder]);
    return {
      id,
      title,
      files,
      owner: owner?.key ?? "",
      folded: byFolder.length > 1 && folded.has(id),
    };
  });
  const rows: NativeReviewDiffRow[] = [];
  const files: NativeReviewDiffFile[] = [];
  const folderIds = new Set<string>();
  const firstInFolder = new Map<string, string>();
  for (const group of groups.sort((a, b) => a.owner.localeCompare(b.owner))) {
    if (groups.length > 1) {
      folderIds.add(group.id);
      rows.push({
        kind: "file",
        isFolder: true,
        id: group.id,
        fileId: group.id,
        filePath: group.title,
        ...(split ? { splitCell: "header" } : {}),
      });
      if (group.folded) continue;
      firstInFolder.set(group.id, group.files[0]!.id);
    }
    for (const file of group.files) {
      files.push(file);
      const { name, folder } = reviewFileParts(file.path);
      for (const row of rowsByFile.get(file.id) ?? []) {
        if (row.kind !== "file") {
          rows.push(row);
          continue;
        }
        const previous =
          row.previousPath && row.previousPath !== file.path
            ? row.previousPath + " → " + file.path
            : "";
        rows.push({
          ...row,
          filePath: name,
          text: previous || folder || ".",
          ...(split ? { splitCell: "header" } : {}),
        });
      }
    }
  }
  return {
    data: { ...data, rows: split ? splitReviewCells(rows) : rows, files },
    groups,
    folderIds,
    firstInFolder,
    ids: files.map((file) => file.id),
  };
}
