import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  buildProjectGroups,
  partitionHiddenThreads,
  selectProjectGroupingSettings,
} from "@t3tools/client-runtime/state/project-grouping";
import type { ContextMenuItem, ScopedThreadRef } from "@t3tools/contracts";

import { useSplitThreadMenu } from "../../components/sidebar/SplitChatGroups";
import {
  setThreadsHidden,
  useHideProject,
  useHideThreads,
  useProjectsByVisibility,
} from "../../hooks/useHiddenProjects";
import { useInterfaceTranslator } from "../../hooks/useInterfaceTranslator";
import { useClientSettings } from "../../hooks/useSettings";
import { attachHoverMarker } from "../../microMotionMarkers";
import type { SidebarProjectSnapshot } from "../../sidebarProjectGrouping";
import { useAllEnvironmentShellsBootstrapped } from "../../state/entities";
import { usePrimaryEnvironmentId } from "../../state/environments";
import type { BetterT3ThreadMenuState } from "../threadMenu";

export function attachBetterT3SidebarHoverMarker(element: HTMLDivElement | null) {
  if (!element) return;
  return attachHoverMarker(element, "[data-hover-surface]", "bg-sidebar-row-hover");
}

/** The one thread a context drag carries, which is what the split view accepts. */
export function betterT3SplitDragThread(
  threads: readonly ScopedThreadRef[],
  contextDragKey: string | null,
): ScopedThreadRef | null {
  const [thread] = threads;
  return thread && threads.length === 1 && contextDragKey === scopedThreadKey(thread)
    ? thread
    : null;
}

/** What the fork adds to the sidebar: hidden projects and chats, the split view and its copy. */
export function useBetterT3Sidebar() {
  const translate = useInterfaceTranslator().message;
  const { projects, listed: listedProjects, hidden: hiddenProjects } = useProjectsByVisibility();
  const projectGroupingSettings = useClientSettings(selectProjectGroupingSettings);
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const { readSplitMenu, splitId } = useSplitThreadMenu();
  const shellsBootstrapped = useAllEnvironmentShellsBootstrapped();
  const hiddenThreadKeys = useClientSettings((s) => s.sidebarHiddenThreads);
  const hideProject = useHideProject();
  const hideThreads = useHideThreads();
  // Hidden projects still count: New thread asks where to start while more than one exists.
  const newThreadProjectGroups = buildProjectGroups({
    projects,
    settings: projectGroupingSettings,
    preferredEnvironmentId: primaryEnvironmentId,
    groupScratchProjects: true,
  });
  const listedProjectKeys =
    hiddenProjects.length === 0
      ? null
      : new Set(listedProjects.map((project) => `${project.environmentId}:${project.id}`));
  return {
    translate,
    splitId,
    shellsBootstrapped,
    listedProjectKeys,
    newThreadProjectGroupCounts: {
      open: newThreadProjectGroups.filter((group) => !group.archived).length,
      all: newThreadProjectGroups.length,
    },
    /** The chats this device's sidebar lists. */
    shownThreads: (threads: readonly EnvironmentThreadShell[]) =>
      partitionHiddenThreads(threads, hiddenThreadKeys).listed,
    hideSelectionMenuItem: (count: number): ContextMenuItem<"hide"> => ({
      id: "hide",
      label: translate("sidebar.thread.menu.hideMany", { count }),
      icon: "eye-off",
    }),
    hideSelection: (threads: readonly EnvironmentThreadShell[]) =>
      hideThreads(
        threads.map((thread) => ({
          ref: scopeThreadRef(thread.environmentId, thread.id),
          title: thread.title,
        })),
      ),
    hideProject,
    /** The fork's entries of one thread's menu and what choosing one of them does. */
    readThreadMenu: (
      threadRef: ScopedThreadRef,
      thread: EnvironmentThreadShell,
      projectGroups: readonly SidebarProjectSnapshot[],
    ) => {
      const split = readSplitMenu(threadRef);
      const projectGroup =
        projectGroups.find((project) =>
          project.memberProjectRefs.some(
            (projectRef) =>
              projectRef.environmentId === thread.environmentId &&
              projectRef.projectId === thread.projectId,
          ),
        ) ?? null;
      const state: BetterT3ThreadMenuState = {
        leadingItems: split.items,
        hideProjectLabel: projectGroup?.displayName ?? null,
        isHidden: hiddenThreadKeys.includes(scopedThreadKey(threadRef)),
      };
      return {
        state,
        /** True when the clicked entry was one of the fork's. */
        run: (action: string): boolean => {
          switch (action) {
            case "split-left":
            case "split-right":
              split.run(action);
              return true;
            case "hide-project":
              if (projectGroup) hideProject(projectGroup);
              return true;
            case "hide-thread":
              hideThreads([{ ref: threadRef, title: thread.title }]);
              return true;
            case "show-thread":
              setThreadsHidden([threadRef], false);
              return true;
            default:
              return false;
          }
        },
      };
    },
  };
}
