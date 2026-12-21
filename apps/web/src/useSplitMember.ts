import { useAtomValue } from "@effect/atom-react";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { threadKey } from "@t3tools/client-runtime/state/entities";
import {
  areProjectsHidden,
  areThreadsHidden,
  resolveProjectDisplayTitle,
  selectProjectGroupingSettings,
} from "@t3tools/client-runtime/state/project-grouping";
import { isListedThreadLineage, type ScopedThreadRef } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useClientSettings } from "./hooks/useSettings";
import {
  useAnyEnvironmentHiding,
  useProject,
  useProjects,
  useQuietThreadShell,
} from "./state/entities";
import { useEnvironment } from "./state/environments";
import { useEnvironmentQuery } from "./state/query";
import { useEnvironmentShellStatus } from "./state/shell";
import { environmentThreadShells, threadFamilies } from "./state/threads";

export function useSplitMember(ref: ScopedThreadRef) {
  const gt = useGT();
  const environment = useEnvironment(ref.environmentId);
  const shell = useQuietThreadShell(ref);
  const live = useEnvironmentShellStatus(ref.environmentId) === "live";
  const family = useEnvironmentQuery(
    live && shell === null ? threadFamilies.familyAtom(ref.environmentId, ref.threadId) : null,
  );
  const thread = shell ?? family.data?.threads.find((row) => row.id === ref.threadId);
  const projectRef = thread ? scopeProjectRef(ref.environmentId, thread.projectId) : null;
  const project = useProject(projectRef);
  const projects = useProjects();
  const settings = useClientSettings(selectProjectGroupingSettings);
  const hiddenThreads = useClientSettings((s) => s.sidebarHiddenThreads);
  const hiddenProjects = useClientSettings((s) => s.sidebarHiddenProjects);
  const hiddenKeys = useAtomValue(environmentThreadShells.hiddenThreadKeysAtom);
  const hiding = useAnyEnvironmentHiding();
  const hidden =
    hiddenKeys.has(threadKey(ref)) ||
    (hiding && !shell) ||
    areThreadsHidden(hiddenThreads, [ref]) ||
    (projectRef ? areProjectsHidden(hiddenProjects, [projectRef]) : hiddenProjects.length > 0) ||
    (thread !== undefined && !isListedThreadLineage(thread.lineage));
  const archived = live && (thread?.deletedAt != null || thread?.archivedAt != null);
  const loading = !thread && live && !family.data && !family.error;
  const unavailable = hidden || archived || !thread;
  return {
    hidden,
    archived,
    loading,
    projectRef,
    title: unavailable
      ? loading
        ? gt`Loading the thread…`
        : gt`Thread unavailable`
      : thread.title.trim() || gt`Thread`,
    project:
      unavailable || !project
        ? ""
        : project.isScratch
          ? gt`No project`
          : resolveProjectDisplayTitle(project, projects, settings),
    machine: hidden ? "" : (environment?.label ?? ""),
  };
}
