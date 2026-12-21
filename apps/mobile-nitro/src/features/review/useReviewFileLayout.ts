import { adjacentReviewFileId } from "@t3tools/client-runtime/mobile-review-files";
import { msg } from "gt-i18n";
import { useMemo, useState } from "react";
import { useMessages } from "../../i18n/messages.ts";
import type { NavigationFilter } from "../../ui/NavigationBar.tsx";
import type { NativeReviewDiffData } from "./nativeReviewDiffAdapter.ts";
import type { ReviewRepositoryGroup } from "./reviewModel.ts";
import { projectReviewFiles } from "./reviewFileLayout.ts";

const EMPTY_IDS = new Set<string>();
const NO_REPOSITORIES: readonly ReviewRepositoryGroup[] = [];

export function useReviewFileLayout(input: {
  readonly data: NativeReviewDiffData;
  readonly scope: string;
  readonly repositories?: readonly ReviewRepositoryGroup[] | undefined;
  readonly viewed: ReadonlySet<string>;
  readonly supportsViewed: boolean;
  readonly selectedFileId: string | null;
  readonly onJump: (fileId: string) => void;
}) {
  const m = useMessages();
  const [folded, setFolded] = useState<ReadonlySet<string>>(EMPTY_IDS);
  const [hideViewed, setHideViewed] = useState(false);
  const [wide, setWide] = useState(false);
  const [sideBySide, setSideBySide] = useState(false);

  const split = wide && sideBySide;
  const { data, scope, supportsViewed, repositories = NO_REPOSITORIES } = input;
  const hidden = supportsViewed && hideViewed ? input.viewed : EMPTY_IDS;
  const projected = useMemo(
    () => projectReviewFiles({ data, scope, repositories, hidden, folded, split }),
    [data, scope, repositories, hidden, folded, split],
  );
  const { ids, folderIds, firstInFolder } = projected;
  const current =
    input.selectedFileId && ids.includes(input.selectedFileId)
      ? input.selectedFileId
      : (ids[0] ?? null);
  const previous = adjacentReviewFileId(ids, current, -1);
  const next = adjacentReviewFileId(ids, current, 1);
  const filters: NavigationFilter[] = [];
  const group = m(msg("Files"));
  if (supportsViewed)
    filters.push({ id: "hide-viewed", title: m(msg("Hide viewed files")), on: hideViewed, group });
  if (wide)
    filters.push({
      id: "side-by-side",
      title: m(msg("Side by side")),
      on: sideBySide,
      group: m(msg({ context: "menu section, display options" })`View`),
    });
  if (ids.length > 1) {
    filters.push({
      id: "previous-file",
      title: m(msg("Previous file")),
      on: false,
      disabled: previous === null,
      group,
    });
    filters.push({
      id: "next-file",
      title: m(msg("Next file")),
      on: false,
      disabled: next === null,
      group,
    });
  }
  if (folderIds.size > 0)
    filters.push({
      id: "unfold-folders",
      title: m(msg("Expand all folders")),
      on: false,
      disabled: ![...folderIds].some((id) => folded.has(id)),
      group,
    });
  return {
    ...projected,
    filters,
    hiddenAll: data.files.length > 0 && projected.data.rows.length === 0,
    onFilter: (id: string) => {
      switch (id) {
        case "hide-viewed":
          setHideViewed((value) => !value);
          break;
        case "side-by-side":
          setSideBySide((value) => !value);
          break;
        case "unfold-folders":
          setFolded(EMPTY_IDS);
          break;
        case "previous-file":
          if (previous) input.onJump(previous);
          break;
        case "next-file":
          if (next) input.onJump(next);
          break;
        default:
          return false;
      }
      return true;
    },
    onVisibleFile: (id: string | null) => {
      const file =
        id === null ? (ids[0] ?? null) : (firstInFolder.get(id) ?? (folderIds.has(id) ? null : id));
      return file;
    },
    onViewportWidth: (width: number) => setWide(width >= 800),
    onFileSwipe: (id: string, forward: boolean) => {
      const file = adjacentReviewFileId(ids, id, forward ? 1 : -1);
      if (file) input.onJump(file);
    },
    collapsedIds: (collapsed: readonly string[]) => [...collapsed, ...folded],
    toggleFolder: (id: string) => {
      if (!folderIds.has(id)) return false;
      setFolded((current) => {
        const next = new Set(current);
        if (!next.delete(id)) next.add(id);
        return next;
      });
      return true;
    },
  };
}
