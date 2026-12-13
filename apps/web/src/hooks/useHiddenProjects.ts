import {
  areProjectsHidden,
  areThreadsHidden,
  partitionHiddenProjects,
  withProjectsHidden,
  withThreadsHidden,
} from "@t3tools/client-runtime/state/project-grouping";
import type { ScopedProjectRef, ScopedThreadRef } from "@t3tools/contracts";

import { stackedThreadToast, toastManager } from "../components/ui/toast";
import { useProjects } from "../state/entities";
import { useInterfaceTranslator } from "./useInterfaceTranslator";
import { getClientSettings, updateClientSettings, useClientSettings } from "./useSettings";

/** This device's projects, split into the ones its sidebar lists and the ones it hides. */
export function useProjectsByVisibility() {
  const projects = useProjects();
  const hiddenProjectKeys = useClientSettings((settings) => settings.sidebarHiddenProjects);
  return { projects, ...partitionHiddenProjects(projects, hiddenProjectKeys) };
}

export function useAreProjectsHidden(refs: ReadonlyArray<ScopedProjectRef>): boolean {
  const hiddenProjectKeys = useClientSettings((settings) => settings.sidebarHiddenProjects);
  return areProjectsHidden(hiddenProjectKeys, refs);
}

export function setProjectsHidden(refs: ReadonlyArray<ScopedProjectRef>, hidden: boolean): void {
  const current = getClientSettings().sidebarHiddenProjects;
  // Adding a folder that is not hidden reaches this too; skip the settings write.
  if (!hidden && !refs.some((ref) => areProjectsHidden(current, [ref]))) return;
  void updateClientSettings({ sidebarHiddenProjects: withProjectsHidden(current, refs, hidden) });
}

/** Hides a project and says where it went, since its rows leave the sidebar at once. */
export function useHideProject() {
  const translate = useInterfaceTranslator().message;
  return (project: {
    readonly displayName: string;
    readonly memberProjectRefs: ReadonlyArray<ScopedProjectRef>;
  }) => {
    setProjectsHidden(project.memberProjectRefs, true);
    const toastId = toastManager.add(
      stackedThreadToast({
        type: "success",
        title: translate("sidebar.project.hidden", { project: project.displayName }),
        description: translate("sidebar.project.hiddenDescription"),
        actionProps: {
          children: translate("sidebar.thread.undo"),
          onClick: () => {
            toastManager.close(toastId);
            setProjectsHidden(project.memberProjectRefs, false);
          },
        },
        data: { hideCopyButton: true },
      }),
    );
  };
}

export function readThreadHidden(ref: ScopedThreadRef): boolean {
  return areThreadsHidden(getClientSettings().sidebarHiddenThreads, [ref]);
}

export function setThreadsHidden(refs: ReadonlyArray<ScopedThreadRef>, hidden: boolean): void {
  const current = getClientSettings().sidebarHiddenThreads;
  if (!hidden && !refs.some((ref) => areThreadsHidden(current, [ref]))) return;
  void updateClientSettings({ sidebarHiddenThreads: withThreadsHidden(current, refs, hidden) });
}

/** Hides chats with the same Undo toast as a hidden project, since their rows leave at once. */
export function useHideThreads() {
  const translate = useInterfaceTranslator().message;
  return (threads: ReadonlyArray<{ readonly ref: ScopedThreadRef; readonly title: string }>) => {
    if (threads.length === 0) return;
    const refs = threads.map((thread) => thread.ref);
    setThreadsHidden(refs, true);
    const toastId = toastManager.add(
      stackedThreadToast({
        type: "success",
        title:
          threads.length === 1
            ? translate("sidebar.thread.hidden", { thread: threads[0]!.title })
            : translate("sidebar.thread.hiddenMany", { count: threads.length }),
        description: translate(
          threads.length === 1
            ? "sidebar.thread.hiddenDescription"
            : "sidebar.thread.hiddenManyDescription",
        ),
        actionProps: {
          children: translate("sidebar.thread.undo"),
          onClick: () => {
            toastManager.close(toastId);
            setThreadsHidden(refs, false);
          },
        },
        data: { hideCopyButton: true },
      }),
    );
  };
}
