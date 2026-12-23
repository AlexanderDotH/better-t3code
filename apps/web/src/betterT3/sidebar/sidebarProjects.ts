import { partitionHiddenProjects } from "@t3tools/client-runtime/state/project-grouping";

import { useClientSettings } from "../../hooks/useSettings";
import type { Project } from "../../types";

/**
 * The projects the sidebar groups: the ones this device lists, unless the caller names its own
 * set (the hidden ones in Settings, or all of them where hiding does not apply).
 */
export function useBetterT3SidebarProjects(
  projects: ReadonlyArray<Project>,
  override: ReadonlyArray<Project> | undefined,
): ReadonlyArray<Project> {
  const hiddenProjectKeys = useClientSettings((settings) => settings.sidebarHiddenProjects);
  return override ?? partitionHiddenProjects(projects, hiddenProjectKeys).listed;
}
