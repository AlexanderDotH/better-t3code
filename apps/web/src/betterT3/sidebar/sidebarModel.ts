import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  THREAD_LIST_SETTLED_INITIAL_COUNT,
  THREAD_LIST_SETTLED_PAGE_COUNT,
} from "@t3tools/client-runtime/state/thread-list";
import { groupProjectIdsByEnvironment } from "@t3tools/client-runtime/state/thread-search";
import { resolveThreadSidebarLifecycle } from "@t3tools/client-runtime/state/thread-settled";
import {
  unloadedOlderSettledCount,
  type OlderSettledScope,
} from "@t3tools/client-runtime/state/threads";
import { useState, type Dispatch, type SetStateAction } from "react";

import {
  groupSidebarThreadsByProject,
  resolveSidebarFolderDot,
  sidebarFolderExpansionKeys,
  type SidebarSection,
} from "../../components/Sidebar.logic";
import {
  previewSidebarFolderThreads,
  resolveProjectHeaderClickAction,
  resolveSidebarFolderSettled,
} from "./sidebarLogic";
import { useBetterT3DeviceFeature } from "../../hooks/useBetterT3Feature";
import { useNowMinute } from "../../hooks/useNowMinute";
import { useProjectThreadPreviewCount } from "../../projectThreadPreviewSync";
import { splitSidebarActiveThreadsByProjectActivity } from "../../sidebarProjectActivity";
import type { SidebarProjectSnapshot } from "../../sidebarProjectGrouping";
import { useServerConfigs } from "../../state/entities";
import type { useOlderSettledShelf } from "../../state/olderSettledShelf";
import { resolveProjectExpanded, useUiStateStore } from "../../uiStateStore";

const EMPTY_THREADS: readonly EnvironmentThreadShell[] = [];

function threadShellKey(thread: Pick<EnvironmentThreadShell, "environmentId" | "id">): string {
  return scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
}

function routeThreadOnly(
  threads: readonly EnvironmentThreadShell[],
  routeThreadKey: string | null,
): readonly EnvironmentThreadShell[] {
  if (routeThreadKey === null) return EMPTY_THREADS;
  const routeThread = threads.find((thread) => threadShellKey(thread) === routeThreadKey);
  return routeThread === undefined ? EMPTY_THREADS : [routeThread];
}

/**
 * The fork's reading of the sidebar partition: boring mode starts each folder with its favorites,
 * and outside boring mode idle projects' active threads move to the Older projects shelf.
 */
export function useBetterT3SidebarModel(
  partition: {
    readonly pinnedThreads: readonly EnvironmentThreadShell[];
    readonly activeThreads: readonly EnvironmentThreadShell[];
    readonly visibleThreads: readonly EnvironmentThreadShell[];
  },
  groups: {
    readonly folderGroups: readonly SidebarProjectSnapshot[] | null;
    // Set outside boring mode: idle projects' active threads move to the Older projects shelf.
    readonly olderProjectGroups: readonly SidebarProjectSnapshot[] | null;
    readonly routeRowThreadKey: string | null;
  },
) {
  const { folderGroups, olderProjectGroups, routeRowThreadKey } = groups;
  const nowMinute = useNowMinute();
  const serverConfigs = useServerConfigs();
  const storedOlderProjectsExpanded = useUiStateStore(
    (store) => store.sidebarOlderProjectsExpanded,
  );
  const [dismissedOlderRouteKey, setDismissedOlderRouteKey] = useState<string | null>(null);
  const setOlderProjectsExpanded = useUiStateStore(
    (store) => store.setSidebarOlderProjectsExpanded,
  );
  // Boring mode starts each project's folder with its favorites, so there is no shelf above them.
  const pinnedThreads = folderGroups === null ? partition.pinnedThreads : EMPTY_THREADS;
  const activitySplit =
    olderProjectGroups === null
      ? null
      : splitSidebarActiveThreadsByProjectActivity({
          projects: olderProjectGroups,
          threads: partition.visibleThreads,
          // Grouped rows keep their shared outline in the upstream Active section.
          activeThreads: partition.activeThreads.filter((thread) => thread.group == null),
          nowMs: Date.parse(`${nowMinute}:00.000Z`),
          isThreadSettled: (thread) => {
            const config = serverConfigs.get(thread.environmentId);
            return (
              resolveThreadSidebarLifecycle(thread, {
                now: `${nowMinute}:00.000Z`,
                autoSettleAfterDays: config?.settings?.sidebarAutoSettleAfterDays ?? null,
                autoSettleOnMerge: config?.settings?.sidebarAutoSettleOnMerge ?? false,
                supportsSettlement: config?.environment?.capabilities.threadSettlement === true,
                supportsSnooze: config?.environment?.capabilities.threadSnooze === true,
              }) === "settled"
            );
          },
        });
  const olderThreadKeys = new Set((activitySplit?.olderThreads ?? []).map(threadShellKey));
  const activeThreads =
    folderGroups === null
      ? partition.activeThreads.filter((thread) => !olderThreadKeys.has(threadShellKey(thread)))
      : [...partition.pinnedThreads, ...partition.activeThreads];
  const olderThreads = activitySplit?.olderThreads ?? EMPTY_THREADS;
  const olderRouteKey =
    routeRowThreadKey !== null && olderThreadKeys.has(routeRowThreadKey) ? routeRowThreadKey : null;
  const olderProjectsExpanded =
    storedOlderProjectsExpanded ||
    (olderRouteKey !== null && olderRouteKey !== dismissedOlderRouteKey);
  const visibleOlderThreads = olderProjectsExpanded
    ? olderThreads
    : routeThreadOnly(olderThreads, routeRowThreadKey);
  return {
    folderGroups,
    routeRowThreadKey,
    visibleThreads: partition.visibleThreads,
    pinnedThreads,
    activeThreads,
    olderThreads,
    visibleOlderThreads,
    olderProjectCount: activitySplit?.olderProjectCount ?? 0,
    olderProjectsExpanded,
    toggleOlderProjects: () => {
      setDismissedOlderRouteKey(olderProjectsExpanded ? olderRouteKey : null);
      setOlderProjectsExpanded(!olderProjectsExpanded);
    },
    // Boring mode lists settled chats inside their project folder instead of on the shelf.
    settledInFolders: folderGroups !== null,
  };
}

/**
 * The fork's part of what `useSidebarThreads` returns: settled chats inside their folders, the
 * folder preview count, the Older projects rows and the header click that shows more or less.
 * Spread it over the upstream result.
 */
export function useBetterT3SidebarThreads(
  model: ReturnType<typeof useBetterT3SidebarModel>,
  upstream: {
    readonly workingThreads: readonly EnvironmentThreadShell[];
    readonly snoozedThreads: readonly EnvironmentThreadShell[];
    readonly settledThreads: readonly EnvironmentThreadShell[];
    readonly shelves: {
      readonly settledCount: number;
      readonly hiddenSettledCount: number;
      readonly renderedSettledThreads: readonly EnvironmentThreadShell[];
      readonly visibleSnoozedThreads: readonly EnvironmentThreadShell[];
      readonly visibleWorkingThreads: readonly EnvironmentThreadShell[];
    };
    readonly olderSettledShelf: ReturnType<typeof useOlderSettledShelf>;
    readonly keepEmptyFolders: (group: SidebarProjectSnapshot) => boolean;
    readonly projectExpandedById: Parameters<typeof resolveProjectExpanded>[0];
    readonly setProjectExpanded: (keys: readonly string[], expanded: boolean) => void;
    readonly showAllFolderKeys: ReadonlySet<string>;
    readonly setShowAllFolderKeys: Dispatch<SetStateAction<ReadonlySet<string>>>;
  },
) {
  const {
    workingThreads,
    snoozedThreads,
    settledThreads,
    shelves,
    olderSettledShelf,
    keepEmptyFolders: keepEmpty,
    projectExpandedById,
    setProjectExpanded,
    showAllFolderKeys,
    setShowAllFolderKeys,
  } = upstream;
  const { visibleSnoozedThreads, visibleWorkingThreads } = shelves;
  const {
    folderGroups,
    routeRowThreadKey,
    visibleThreads: partitionVisibleThreads,
    pinnedThreads,
    activeThreads,
    olderThreads,
    visibleOlderThreads,
    settledInFolders,
  } = model;
  const shiftClickShowLess = useBetterT3DeviceFeature("chat.shiftClickShowLess");
  const { count: folderPreviewCount } = useProjectThreadPreviewCount();
  const [folderSettledCounts, setFolderSettledCounts] = useState<ReadonlyMap<string, number>>(
    () => new Map(),
  );
  const setFolderShowsAll = (group: SidebarProjectSnapshot, showAll: boolean) =>
    setShowAllFolderKeys((current) => {
      if (current.has(group.projectKey) === showAll) return current;
      const next = new Set(current);
      if (showAll) next.add(group.projectKey);
      else next.delete(group.projectKey);
      return next;
    });
  const settledCount = settledInFolders ? 0 : shelves.settledCount;
  const hiddenSettledCount = settledInFolders ? 0 : shelves.hiddenSettledCount;
  const renderedSettledThreads = settledInFolders ? EMPTY_THREADS : shelves.renderedSettledThreads;
  const settledByFolder =
    folderGroups === null
      ? null
      : new Map(
          groupSidebarThreadsByProject(folderGroups, settledThreads, () => true).map((folder) => {
            const refs = folder.group.memberProjectRefs;
            const membersByEnvironment = groupProjectIdsByEnvironment(refs);
            const scopes: OlderSettledScope[] = [
              ...new Set(refs.map((ref) => ref.environmentId)),
            ].map((environmentId) => ({
              environmentId,
              projectIds: membersByEnvironment[environmentId] ?? [],
            }));
            return [
              folder.group.projectKey,
              {
                scopes,
                threads: folder.threads,
                unloadedCount: unloadedOlderSettledCount({
                  olderSettled: (environmentId) =>
                    olderSettledShelf.environments.get(environmentId)?.older ?? null,
                  scopes,
                  threads: partitionVisibleThreads,
                }),
              },
            ] as const;
          }),
        );
  const projectFolders =
    folderGroups === null
      ? null
      : groupSidebarThreadsByProject(folderGroups, activeThreads, (group) => {
          const settled = settledByFolder?.get(group.projectKey);
          return (
            keepEmpty(group) ||
            (!group.archived && (settled?.threads.length ?? 0) + (settled?.unloadedCount ?? 0) > 0)
          );
        }).map((folder) => {
          const collapsed = !resolveProjectExpanded(
            projectExpandedById,
            sidebarFolderExpansionKeys(folder.group),
          );
          const showAll = !collapsed && showAllFolderKeys.has(folder.group.projectKey);
          const visibleCount = collapsed
            ? null
            : (folderSettledCounts.get(folder.group.projectKey) ?? null);
          const settledEntry = settledByFolder?.get(folder.group.projectKey);
          const settled = {
            ...resolveSidebarFolderSettled({
              threads: settledEntry?.threads ?? EMPTY_THREADS,
              unloadedCount: settledEntry?.unloadedCount ?? 0,
              visibleCount,
              isRouteThread: (thread) => threadShellKey(thread) === routeRowThreadKey,
            }),
            scopes: settledEntry?.scopes ?? [],
            loadedThreads: settledEntry?.threads ?? EMPTY_THREADS,
            visibleCount: visibleCount ?? 0,
          };
          const preview = previewSidebarFolderThreads(folder.threads, {
            count: folderPreviewCount,
            showAll,
            alwaysVisible: (thread) =>
              thread.pinnedAt != null ||
              threadShellKey(thread) === routeRowThreadKey ||
              resolveSidebarFolderDot([thread]) !== null,
          });
          const visible = new Set(preview.threads.map(threadShellKey));
          return {
            group: folder.group,
            collapsed,
            threads: collapsed
              ? routeThreadOnly(folder.threads, routeRowThreadKey)
              : preview.threads,
            hiddenThreads: folder.threads.filter((thread) =>
              collapsed
                ? threadShellKey(thread) !== routeRowThreadKey
                : !visible.has(threadShellKey(thread)),
            ),
            canShowLess: !collapsed && preview.canShowLess,
            settled,
          };
        });
  const orderedThreads = [
    ...pinnedThreads,
    ...(projectFolders === null
      ? activeThreads
      : projectFolders.flatMap((folder) => [...folder.threads, ...folder.settled.threads])),
    ...visibleOlderThreads,
    ...visibleWorkingThreads,
    ...visibleSnoozedThreads,
    ...renderedSettledThreads,
  ];
  const sectionByThreadKey = new Map<string, SidebarSection>();
  for (const [list, section] of [
    [pinnedThreads, "pinned"],
    [activeThreads, "active"],
    [olderThreads, "active"],
    [workingThreads, "working"],
    [snoozedThreads, "snoozed"],
    [settledThreads, "settled"],
  ] as const) {
    for (const thread of list) sectionByThreadKey.set(threadShellKey(thread), section);
  }
  return {
    pinnedThreads,
    activeThreads,
    olderThreads,
    visibleOlderThreads,
    olderProjectCount: model.olderProjectCount,
    olderProjectsExpanded: model.olderProjectsExpanded,
    toggleOlderProjects: model.toggleOlderProjects,
    searchableThreads: [
      ...pinnedThreads,
      ...activeThreads,
      ...olderThreads,
      ...workingThreads,
      ...snoozedThreads,
      ...settledThreads,
    ],
    settledCount,
    hiddenSettledCount,
    projectFolders,
    toggleFolderSettled: (group: SidebarProjectSnapshot) =>
      setFolderSettledCounts((current) => {
        const next = new Map(current);
        if (!next.delete(group.projectKey))
          next.set(group.projectKey, THREAD_LIST_SETTLED_INITIAL_COUNT);
        return next;
      }),
    showMoreFolderSettled: (group: SidebarProjectSnapshot) =>
      setFolderSettledCounts((current) =>
        new Map(current).set(
          group.projectKey,
          (current.get(group.projectKey) ?? 0) + THREAD_LIST_SETTLED_PAGE_COUNT,
        ),
      ),
    toggleProjectFolder: (
      group: SidebarProjectSnapshot,
      click: { readonly button: number; readonly detail: number; readonly shiftKey: boolean },
    ) => {
      const keys = sidebarFolderExpansionKeys(group);
      const expanded = resolveProjectExpanded(projectExpandedById, keys);
      const action = resolveProjectHeaderClickAction({
        button: click.button,
        detail: click.detail,
        projectExpanded: expanded,
        canShowLess: showAllFolderKeys.has(group.projectKey),
        shiftKey: shiftClickShowLess && click.shiftKey,
      });
      if (action === "toggle-expanded") {
        setProjectExpanded(keys, !expanded);
        return;
      }
      setFolderShowsAll(group, action === "show-more");
    },
    renderedSettledThreads,
    orderedThreadKeys: orderedThreads.map(threadShellKey),
    threadByKey: new Map(orderedThreads.map((thread) => [threadShellKey(thread), thread] as const)),
    sectionByThreadKey,
    pinnedKeys: pinnedThreads.map(threadShellKey),
    // Older rows are active rows listed after the recent ones.
    activeKeys: [...activeThreads, ...visibleOlderThreads].map(threadShellKey),
  };
}
