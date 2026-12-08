import {
  areProjectsHidden,
  partitionHiddenProjects,
  withProjectsHidden,
} from "@t3tools/client-runtime/state/project-grouping";
import type { ScopedProjectRef } from "@t3tools/contracts";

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
