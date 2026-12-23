import { resolveProjectThreadPreview } from "@t3tools/client-runtime/project-thread-preview";
import type { ContextMenuItem } from "@t3tools/contracts";
import type { SidebarProjectSortOrder } from "@t3tools/contracts/settings";
import type { ThreadSortInput } from "@t3tools/client-runtime/state/thread-sort";
import { msg } from "gt-react";

import {
  sortProjectsByActivity,
  type SidebarProject,
  type ThreadStatusPill,
} from "../../components/Sidebar.logic";
import type { Thread } from "../../types";
import { m, type MessageResolver } from "../messages";

/**
 * An open boring-sidebar folder lists its first `count` threads, plus any
 * `alwaysVisible` ones past them, until the user shows the rest.
 */
export function previewSidebarFolderThreads<T>(
  threads: readonly T[],
  input: {
    readonly count: number;
    readonly showAll: boolean;
    readonly alwaysVisible: (thread: T) => boolean;
  },
): { readonly threads: readonly T[]; readonly hiddenCount: number; readonly canShowLess: boolean } {
  const preview = resolveProjectThreadPreview({
    items: threads,
    count: input.count,
    showAll: false,
    alwaysVisible: input.alwaysVisible,
  });
  if (!preview.hasOverflowingItems || input.showAll) {
    return { threads, hiddenCount: 0, canShowLess: preview.hasOverflowingItems };
  }
  return {
    threads: preview.visibleItems,
    hiddenCount: preview.hiddenItems.length,
    canShowLess: false,
  };
}

/**
 * A boring-sidebar folder's settled threads behind its own toggle. `visibleCount` is null while
 * the toggle is closed, where only the open thread stays listed.
 */
export function resolveSidebarFolderSettled<T>(input: {
  readonly threads: readonly T[];
  readonly unloadedCount: number;
  readonly visibleCount: number | null;
  readonly isRouteThread: (thread: T) => boolean;
}): {
  readonly threads: readonly T[];
  readonly hiddenCount: number;
  readonly canToggle: boolean;
  readonly open: boolean;
} {
  const { threads, unloadedCount, visibleCount } = input;
  const listed = visibleCount === null ? [] : threads.slice(0, visibleCount);
  const routeThread = threads.find(input.isRouteThread);
  const rendered =
    routeThread === undefined || listed.includes(routeThread) ? listed : [...listed, routeThread];
  const total = threads.length + unloadedCount;
  return {
    threads: rendered,
    hiddenCount: visibleCount === null ? 0 : Math.max(0, total - rendered.length),
    canToggle: total > 0,
    open: visibleCount !== null,
  };
}

export async function archiveSelectedThreadEntries<
  TEntry extends { readonly threadKey: string },
  TResult extends { readonly _tag: "Success" | "Failure" },
>(input: {
  entries: readonly TEntry[];
  archive: (entry: TEntry, onArchived: () => void) => Promise<TResult>;
}): Promise<{
  archivedThreadKeys: readonly string[];
  mutationFailure: Extract<TResult, { readonly _tag: "Failure" }> | null;
  followupFailures: readonly Extract<TResult, { readonly _tag: "Failure" }>[];
}> {
  const archivedThreadKeys: string[] = [];
  const followupFailures: Extract<TResult, { readonly _tag: "Failure" }>[] = [];

  for (const entry of input.entries) {
    let didArchive = false;
    const result = await input.archive(entry, () => {
      didArchive = true;
    });
    if (didArchive || result._tag === "Success") {
      archivedThreadKeys.push(entry.threadKey);
    }
    if (result._tag === "Success") continue;
    const failure = result as Extract<TResult, { readonly _tag: "Failure" }>;
    if (didArchive) {
      followupFailures.push(failure);
      continue;
    }
    return { archivedThreadKeys, mutationFailure: failure, followupFailures };
  }

  return { archivedThreadKeys, mutationFailure: null, followupFailures };
}

export function sortProjectsForSidebar<
  TProject extends SidebarProject,
  TThread extends Pick<Thread, "projectId" | "createdAt" | "updatedAt"> & ThreadSortInput,
>(
  projects: readonly TProject[],
  threads: readonly TThread[],
  sortOrder: SidebarProjectSortOrder,
): TProject[] {
  const threadsByProjectId = new Map<string, TThread[]>();
  for (const thread of threads) {
    const existing = threadsByProjectId.get(thread.projectId) ?? [];
    existing.push(thread);
    threadsByProjectId.set(thread.projectId, existing);
  }

  return sortProjectsByActivity(
    projects,
    sortOrder,
    (project) => threadsByProjectId.get(project.id) ?? [],
    (left, right) => left.title.localeCompare(right.title) || left.id.localeCompare(right.id),
  );
}

export function resolveSidebarProjectSettingsTarget(
  scopedProject: { readonly projectKey: string } | null,
):
  | { readonly to: "/settings/projects" }
  | {
      readonly to: "/projects/$projectKey";
      readonly params: { readonly projectKey: string };
    } {
  if (scopedProject === null) return { to: "/settings/projects" };
  return {
    to: "/projects/$projectKey",
    params: { projectKey: scopedProject.projectKey },
  };
}

export function buildMultiSelectThreadContextMenuItems(
  input: {
    count: number;
    hasRunningThread: boolean;
  },
  resolve: MessageResolver = m,
): readonly ContextMenuItem<"mark-unread" | "archive" | "delete">[] {
  return [
    { id: "mark-unread", label: resolve(msg`Mark unread (${{ count: input.count }})`) },
    {
      id: "archive",
      label: resolve(msg`Archive (${{ count: input.count }})`),
      disabled: input.hasRunningThread,
    },
    { id: "delete", label: resolve(msg`Delete (${{ count: input.count }})`), destructive: true },
  ];
}

export function isThreadStatusAlwaysVisibleInProjectPreview(
  status: ThreadStatusPill | null,
): boolean {
  return status !== null;
}

export function shouldClearThreadSelectionOnMouseDown(target: HTMLElement | null): boolean {
  if (target === null) return true;
  return !target.closest(THREAD_SELECTION_SAFE_SELECTOR);
}

export function resolveProjectHeaderClickAction(input: {
  button: number;
  detail: number;
  projectExpanded: boolean;
  canShowLess: boolean;
  shiftKey: boolean;
}): "show-more" | "show-less" | "toggle-expanded" {
  const isShiftLeftClick = input.button === 0 && input.detail > 0 && input.shiftKey;
  if (!input.projectExpanded || !isShiftLeftClick) return "toggle-expanded";
  return input.canShowLess ? "show-less" : "show-more";
}

export function resolveLegacySidebarProjectThreadIds<TThreadId>(input: {
  projectExpanded: boolean;
  pinnedCollapsedThreadId: TThreadId | null;
  resolveExpandedThreadIds: () => readonly TThreadId[];
}): readonly TThreadId[] {
  if (input.projectExpanded) {
    return input.resolveExpandedThreadIds();
  }
  return input.pinnedCollapsedThreadId === null ? [] : [input.pinnedCollapsedThreadId];
}

export function getSidebarThreadIdsToPrewarm<TThreadId>(
  visibleThreadIds: readonly TThreadId[],
  limit = SIDEBAR_THREAD_PREWARM_LIMIT,
): TThreadId[] {
  return visibleThreadIds.slice(0, Math.max(0, limit));
}

export function isContextMenuPointerDown(input: {
  button: number;
  ctrlKey: boolean;
  isMac: boolean;
}): boolean {
  if (input.button === 2) return true;
  return input.isMac && input.button === 0 && input.ctrlKey;
}

export function resolveProjectStatusIndicator(
  statuses: ReadonlyArray<ThreadStatusPill | null>,
): ThreadStatusPill | null {
  let highestPriorityStatus: ThreadStatusPill | null = null;

  for (const status of statuses) {
    if (status === null) continue;
    if (
      highestPriorityStatus === null ||
      (THREAD_STATUS_PRIORITY[status.label] ?? 0) >
        (THREAD_STATUS_PRIORITY[highestPriorityStatus.label] ?? 0)
    ) {
      highestPriorityStatus = status;
    }
  }

  return highestPriorityStatus;
}

const SIDEBAR_THREAD_PREWARM_LIMIT = 3;

const THREAD_SELECTION_SAFE_SELECTOR = "[data-thread-item], [data-thread-selection-safe]";

const THREAD_STATUS_PRIORITY: Record<ThreadStatusPill["label"], number> = {
  "Pending Approval": 7,
  "Awaiting Input": 6,
  "Guest Request": 6,
  Failed: 5,
  Working: 4,
  Connecting: 4,
  "Plan Ready": 3,
  "Deep Plan Ready": 3,
  Waiting: 2,
  Completed: 1,
};
