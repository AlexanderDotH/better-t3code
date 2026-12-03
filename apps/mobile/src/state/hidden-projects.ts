import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  partitionHiddenProjects,
  withProjectsHidden,
} from "@t3tools/client-runtime/state/project-grouping";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { ScopedProjectRef } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useMemo } from "react";

import { mobilePreferencesAtom, updateMobilePreferencesAtom } from "./preferences";

const NO_HIDDEN_PROJECTS: ReadonlyArray<string> = [];

/** Splits projects into the ones this device's thread list shows and the ones it hides. */
export function useProjectsByVisibility(projects: ReadonlyArray<EnvironmentProject>) {
  const preferences = useAtomValue(mobilePreferencesAtom);
  const hiddenProjectKeys =
    (AsyncResult.isSuccess(preferences) ? preferences.value.sidebarHiddenProjects : undefined) ??
    NO_HIDDEN_PROJECTS;
  // The thread list's memo boundaries take these as inputs, so they must keep their identity.
  return useMemo(() => {
    const { listed, hidden } = partitionHiddenProjects(projects, hiddenProjectKeys);
    return {
      listed,
      hidden,
      /** Null when no project is hidden, so the usual list needs no project filter. */
      listedRefs:
        hidden.length === 0
          ? null
          : listed.map((project) => ({
              environmentId: project.environmentId,
              projectId: project.id,
            })),
    };
  }, [projects, hiddenProjectKeys]);
}

export function useSetProjectsHidden() {
  const savePreferences = useAtomSet(updateMobilePreferencesAtom);
  return (refs: ReadonlyArray<ScopedProjectRef>, hidden: boolean) =>
    savePreferences({
      transform: (current) => ({
        sidebarHiddenProjects: withProjectsHidden(
          current.sidebarHiddenProjects ?? NO_HIDDEN_PROJECTS,
          refs,
          hidden,
        ),
      }),
    });
}
