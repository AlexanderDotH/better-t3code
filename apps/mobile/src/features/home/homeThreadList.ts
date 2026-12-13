import * as HomeProjectScopes from "@t3tools/client-runtime/state/home-project-scopes";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import { getProjectOrderKey } from "@t3tools/client-runtime/state/project-grouping";
import type {
  EnvironmentId,
  ScopedProjectRef,
  SidebarProjectGroupingMode,
  SidebarProjectSortOrder,
} from "@t3tools/contracts";
import { scopedProjectKey, scopedThreadKey } from "../../lib/scopedEntities";
import type { PendingNewTask } from "../../state/use-pending-new-tasks";
import {
  resolveThreadListV2Status,
  threadHasUnseenCompletion,
  type ThreadListV2ListItem,
} from "../threads/threadListV2";

import { m, type MessageResolver } from "../../i18n/messages";

export {
  findHomeProjectScope,
  homeProjectIconFallbacksByKey,
  resolveHomeProjectFilterScope,
  type HomeProjectScope,
} from "@t3tools/client-runtime/state/home-project-scopes";

export function buildHomeProjectScopes(
  input: {
    readonly projects: ReadonlyArray<EnvironmentProject>;
    readonly environmentId: EnvironmentId | null;
    readonly projectGroupingMode: SidebarProjectGroupingMode;
    readonly projectGroupingOverrides?: Readonly<Record<string, SidebarProjectGroupingMode>>;
  },
  resolve: MessageResolver = m,
): ReadonlyArray<HomeProjectScopes.HomeProjectScope> {
  return HomeProjectScopes.buildHomeProjectScopes(input, resolve);
}

export type HomeProjectSortOrder = SidebarProjectSortOrder;
type HomeProjectScope = HomeProjectScopes.HomeProjectScope;

export type ClassicProjectListItem =
  | { readonly type: "v2-project-header"; readonly key: string; readonly scopeKey: string }
  | {
      readonly type: "v2-project-settled";
      readonly key: string;
      readonly scopeKey: string;
      readonly count: number;
      readonly open: boolean;
    };
export type HomeProjectListItem = ThreadListV2ListItem | ClassicProjectListItem;

export function resolveHomeProjectFilter(
  scopes: ReadonlyArray<HomeProjectScope>,
  keys: ReadonlyArray<string>,
  resolveLegacyScope?: (key: string) => HomeProjectScope | null,
) {
  const selectedScopes = [
    ...new Map(
      keys.flatMap((key) => {
        const scope =
          HomeProjectScopes.findHomeProjectScope(scopes, key) ?? resolveLegacyScope?.(key);
        return scope ? [[scope.key, scope] as const] : [];
      }),
    ).values(),
  ];
  return {
    scopes: selectedScopes,
    keys: selectedScopes.map((scope) => scope.key),
    projectRefs:
      selectedScopes.length > 0 ? selectedScopes.flatMap((scope) => scope.projectRefs) : null,
  };
}

export function reorderHomeProjectKeys(
  keys: ReadonlyArray<string>,
  key: string,
  direction: "up" | "down",
) {
  const ordered = [...new Set(keys)];
  const index = ordered.indexOf(key);
  const destination = index + (direction === "up" ? -1 : 1);
  if (index < 0 || destination < 0 || destination >= ordered.length) return ordered;
  const neighbor = ordered[destination]!;
  ordered[destination] = key;
  ordered[index] = neighbor;
  return ordered;
}

export function resolveProjectFolderAttention(threads: ReadonlyArray<EnvironmentThreadShell>) {
  const statuses = new Set(threads.map(resolveThreadListV2Status));
  if (
    statuses.has("approval") ||
    statuses.has("input") ||
    statuses.has("request") ||
    statuses.has("limited")
  )
    return "attention" as const;
  if (statuses.has("failed")) return "failed" as const;
  if (
    threads.some(
      (thread) =>
        resolveThreadListV2Status(thread) === "ready" && threadHasUnseenCompletion(thread),
    )
  )
    return "unread" as const;
  return statuses.has("working") ? ("working" as const) : null;
}

export function sortHomeProjectScopes(input: {
  readonly scopes: ReadonlyArray<HomeProjectScope>;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly pendingTasks: ReadonlyArray<PendingNewTask>;
  readonly projectSortOrder: HomeProjectSortOrder;
  readonly projectOrder?: ReadonlyArray<string> | undefined;
}): ReadonlyArray<HomeProjectScope> {
  if (input.projectSortOrder === "manual") {
    const order = new Map(input.projectOrder?.map((key, index) => [key, index]));
    return [...input.scopes].sort((first, second) => {
      const rank = (scope: HomeProjectScope) =>
        Math.min(
          order.get(scope.key) ?? Infinity,
          ...scope.projects.map((project) => order.get(getProjectOrderKey(project)) ?? Infinity),
          ...scope.projectRefs.map(
            (ref) => order.get(scopedProjectKey(ref.environmentId, ref.projectId)) ?? Infinity,
          ),
        );
      const firstRank = rank(first);
      const secondRank = rank(second);
      return firstRank === secondRank ? 0 : firstRank < secondRank ? -1 : 1;
    });
  }
  return HomeProjectScopes.sortHomeProjectScopes({
    ...input,
    projectSortOrder: input.projectSortOrder,
  });
}

export interface GroupedThreadListGroup {
  readonly title: string;
  readonly scopeKey: string;
  readonly first: boolean;
  readonly last: boolean;
  readonly collapsed: boolean;
  readonly expanded: boolean;
  readonly hiddenCount: number;
  readonly hiddenThreadCount: number;
  readonly attention: ReturnType<typeof resolveProjectFolderAttention>;
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly projectRefs: ReadonlyArray<ScopedProjectRef>;
  readonly project: EnvironmentProject;
}

type GroupedSortField = "createdAt" | "updatedAt";

/**
 * Rearranges the flat list into project groups for the Classic and Boring layouts. Settled rows
 * fold behind a toggle per project. Boring also starts each group with its favorites and keeps
 * snoozed rows below the groups.
 */
export function buildGroupedThreadListItems(input: {
  readonly rows: ReadonlyArray<ThreadListV2ListItem>;
  readonly scopes: ReadonlyArray<HomeProjectScope>;
  readonly boring: boolean;
  readonly searching: boolean;
  readonly previewCount: number;
  readonly projectSortField: GroupedSortField;
  readonly threadSortField: GroupedSortField;
  readonly collapsedGroups: ReadonlyArray<string> | undefined;
  readonly openSettledGroups: ReadonlyArray<string> | undefined;
  readonly expandedGroups: ReadonlySet<string>;
  readonly selectedThreadKey: string | null;
  readonly selectedProjectKeys?: ReadonlyArray<string>;
  readonly projectSortOrder?: HomeProjectSortOrder;
  readonly projectOrder?: ReadonlyArray<string> | undefined;
}) {
  const rows = input.rows.filter((row) => row.type === "v2-thread" || row.type === "v2-pending");
  const isPinned = (row: ThreadListV2ListItem) => row.type === "v2-thread" && row.item.pinned;
  const isSnoozed = (row: ThreadListV2ListItem) => row.type === "v2-thread" && row.item.snoozed;
  const isSettled = (row: ThreadListV2ListItem) =>
    row.type === "v2-thread" && row.item.variant === "slim" && !row.item.snoozed;
  const isSelected = (row: ThreadListV2ListItem) =>
    row.type === "v2-thread" &&
    scopedThreadKey(row.item.thread.environmentId, row.item.thread.id) === input.selectedThreadKey;
  const below = input.boring ? rows.filter(isSnoozed) : [];
  const groupable = input.boring ? rows.filter((row) => !isSnoozed(row)) : rows;
  const groups = new Map<string, GroupedThreadListGroup>();
  const items: HomeProjectListItem[] = [];
  const included = new Set(below.map((row) => row.key));
  const orderedScopes = sortHomeProjectScopes({
    scopes: input.scopes,
    threads: [],
    pendingTasks: [],
    projectSortOrder:
      input.projectSortOrder ??
      (input.projectSortField === "createdAt" ? "created_at" : "updated_at"),
    projectOrder: input.projectOrder,
  });
  const scopes = [...orderedScopes].sort(
    (first, second) => Number(second.pinned) - Number(first.pinned),
  );
  for (const scope of scopes) {
    const keys = new Set(
      scope.projectRefs.map((ref) => scopedProjectKey(ref.environmentId, ref.projectId)),
    );
    const scopeRows = groupable.filter((row) => {
      const target =
        row.type === "v2-thread"
          ? { environmentId: row.item.thread.environmentId, projectId: row.item.thread.projectId }
          : row.type === "v2-pending"
            ? row.pendingTask
            : null;
      return target !== null && keys.has(scopedProjectKey(target.environmentId, target.projectId));
    });
    if (scope.archived && scopeRows.length === 0) continue;
    // A search lists every match, so nothing it found may hide behind a toggle.
    const settledRows = input.searching ? [] : scopeRows.filter(isSettled);
    const unsettledRows = input.searching ? scopeRows : scopeRows.filter((r) => !isSettled(r));
    const favorites = input.boring ? unsettledRows.filter(isPinned) : [];
    const otherRows = input.boring ? unsettledRows.filter((r) => !isPinned(r)) : [...unsettledRows];
    otherRows.sort((first, second) =>
      first.type === "v2-thread" && second.type === "v2-thread"
        ? Date.parse(second.item.thread[input.threadSortField]) -
          Date.parse(first.item.thread[input.threadSortField])
        : first.type === second.type
          ? 0
          : first.type === "v2-pending"
            ? -1
            : 1,
    );
    const projectRows = [...favorites, ...otherRows];
    const collapsed = input.collapsedGroups?.includes(scope.key) === true;
    const expanded = input.expandedGroups.has(scope.key) || input.searching;
    const previewCount = Math.max(input.previewCount, favorites.length);
    const shown = projectRows.slice(
      0,
      collapsed ? 1 : expanded ? projectRows.length : previewCount,
    );
    const group = {
      title: scope.title,
      scopeKey: scope.key,
      collapsed,
      expanded,
      hiddenCount: Math.max(0, projectRows.length - previewCount),
      hiddenThreadCount: scopeRows.length,
      attention: resolveProjectFolderAttention(
        scopeRows.flatMap((row) => (row.type === "v2-thread" ? [row.item.thread] : [])),
      ),
      projects: scope.projects,
      projectRefs: scope.projectRefs,
      project: scope.representative,
    };
    for (const [index, row] of shown.entries()) {
      groups.set(row.key, { ...group, first: index === 0, last: index === shown.length - 1 });
      items.push(row);
    }
    for (const row of scopeRows) included.add(row.key);
    if (settledRows.length === 0) {
      if (
        shown.length === 0 &&
        !input.searching &&
        (scope.pinned || input.selectedProjectKeys?.includes(scope.key))
      ) {
        const header: ClassicProjectListItem = {
          type: "v2-project-header",
          key: `v2-project-header:${scope.key}`,
          scopeKey: scope.key,
        };
        groups.set(header.key, { ...group, first: true, last: true });
        items.push(header);
      }
      continue;
    }
    const open = input.openSettledGroups?.includes(scope.key) === true;
    const toggle: ClassicProjectListItem = {
      type: "v2-project-settled",
      key: `v2-project-settled:${scope.key}`,
      scopeKey: scope.key,
      count: settledRows.length,
      open,
    };
    // With nothing active, the toggle carries the project's header.
    groups.set(toggle.key, { ...group, first: shown.length === 0, last: false });
    items.push(toggle);
    if (collapsed) continue;
    for (const row of settledRows) {
      if (!open && !isSelected(row)) continue;
      groups.set(row.key, { ...group, first: false, last: false });
      items.push(row);
    }
  }
  items.push(...rows.filter((row) => !included.has(row.key)), ...below);
  return { items, groups };
}
