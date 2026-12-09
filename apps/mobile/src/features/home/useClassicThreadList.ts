import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import { useState } from "react";

import { mobilePreferencesAtom } from "../../state/preferences";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import type { ThreadListV2ListItem } from "../threads/threadListV2";
import {
  buildGroupedThreadListItems,
  type HomeProjectScope,
  type HomeProjectSortOrder,
} from "./homeThreadList";

/**
 * The opt-in classic thread list (`chat.classicSidebar`, stored as `legacyThreadListEnabled`):
 * threads grouped under their projects. Home and the workspace sidebar both list through it.
 */
export function useClassicThreadList() {
  const preferenceResult = useAtomValue(mobilePreferencesAtom);
  const preferences = AsyncResult.isSuccess(preferenceResult) ? preferenceResult.value : undefined;
  const { appearance } = useAppearancePreferences();
  const [expandedProjects, setExpandedProjects] = useState<ReadonlySet<string>>(() => new Set());
  const enabled = preferences?.legacyThreadListEnabled === true;
  const group = (input: {
    readonly rows: ReadonlyArray<ThreadListV2ListItem>;
    readonly scopes: ReadonlyArray<HomeProjectScope>;
    readonly selectedProjectKeys: ReadonlyArray<string>;
    readonly selectedThreadKey: string | null;
    readonly searching: boolean;
    readonly projectSortOrder: HomeProjectSortOrder;
  }) => {
    if (!enabled) return null;
    const projectSortOrder = preferences?.sidebarProjectSortOrder ?? input.projectSortOrder;
    return buildGroupedThreadListItems({
      rows: input.rows,
      scopes: input.scopes,
      selectedProjectKeys: input.selectedProjectKeys,
      projectSortOrder,
      projectOrder: preferences?.sidebarProjectOrder,
      boring: false,
      searching: input.searching,
      previewCount: appearance.projectThreadPreviewCount,
      projectSortField: projectSortOrder === "created_at" ? "createdAt" : "updatedAt",
      threadSortField:
        preferences?.sidebarThreadSortOrder === "created_at" ? "createdAt" : "updatedAt",
      collapsedGroups: preferences?.collapsedProjectGroups,
      openSettledGroups: preferences?.openSettledProjectGroups,
      expandedGroups: expandedProjects,
      selectedThreadKey: input.selectedThreadKey,
    });
  };
  const toggleExpanded = (scopeKey: string) =>
    setExpandedProjects((current) => {
      const next = new Set(current);
      if (!next.delete(scopeKey)) next.add(scopeKey);
      return next;
    });
  return { enabled, group, toggleExpanded };
}
