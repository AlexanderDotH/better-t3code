export function reviewFileParts(path: string) {
  const slash = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return { name: path.slice(slash + 1), folder: slash < 0 ? "" : path.slice(0, slash) };
}

export function groupReviewFiles<T>(files: readonly T[], path: (file: T) => string) {
  const groups = new Map<string, T[]>();
  for (const file of files) {
    const { folder } = reviewFileParts(path(file));
    const group = groups.get(folder);
    if (group) group.push(file);
    else groups.set(folder, [file]);
  }
  return Array.from(groups, ([folder, files]) => ({ folder, files }));
}

export function adjacentReviewFileId(
  ids: readonly string[],
  current: string | null,
  direction: -1 | 1,
) {
  const index = current === null ? -1 : ids.indexOf(current);
  if (index < 0) return direction === 1 ? (ids[0] ?? null) : null;
  return ids[index + direction] ?? null;
}
