import {
  threadChangedRepositories,
  threadGitRepositories,
} from "@t3tools/client-runtime/state/thread-repositories";
import type { ProjectId, ScopedThreadRef } from "@t3tools/contracts";
import { selectThreadGitRepositoryPath, useDiffPanelStore } from "~/diffPanelStore";
import { useQuietThreadProjection } from "~/state/entities";
import { filesystemEnvironment } from "~/state/filesystem";
import { useEnvironmentQuery } from "~/state/query";
import { vcsEnvironment } from "~/state/vcs";

import { resolveThreadGitCheckout } from "../DiffPanel.repository";

export function useGitWorkbenchCheckout(input: {
  readonly threadRef: ScopedThreadRef | null;
  readonly serverThreadRef: ScopedThreadRef | null;
  readonly projectId: ProjectId | null;
  readonly trackedFolders: boolean;
  readonly worktreePath: string | null;
  readonly threadCwd: string | null;
  readonly threadStatus: { readonly isRepo: boolean } | null;
  readonly enabled: boolean;
}) {
  const threadRef = input.enabled ? input.threadRef : null;
  const environmentId = threadRef?.environmentId ?? null;
  const projection = useQuietThreadProjection(input.enabled ? input.serverThreadRef : null);
  const taskFolder = useEnvironmentQuery(
    input.trackedFolders && environmentId !== null && input.worktreePath !== null
      ? filesystemEnvironment.taskFolder({
          environmentId,
          input: { worktreePath: input.worktreePath },
        })
      : null,
  );
  const projectFolders = useEnvironmentQuery(
    input.trackedFolders &&
      environmentId !== null &&
      input.projectId !== null &&
      input.worktreePath === null
      ? filesystemEnvironment.listFolders({ environmentId, input: { projectId: input.projectId } })
      : null,
  );
  const repositories = threadGitRepositories({
    changed: projection === null ? [] : threadChangedRepositories(projection.projection),
    taskFolder: taskFolder.data?.taskFolder ?? null,
    folders: projectFolders.data?.folders ?? null,
    threadCwd: input.threadCwd,
  });
  const repositoryPath = useDiffPanelStore((state) =>
    selectThreadGitRepositoryPath(state, threadRef),
  );
  const { cwd, resolving } = resolveThreadGitCheckout({
    repositories,
    repositoryPath,
    listingPending: taskFolder.isPending || projectFolders.isPending,
    threadFolderIsRepo: input.threadStatus?.isRepo ?? true,
    threadCwd: input.threadCwd,
  });
  const status = useEnvironmentQuery(
    environmentId !== null && cwd !== null
      ? vcsEnvironment.status({ environmentId, input: { cwd } })
      : null,
  );
  return { cwd, status: status.data, statusPending: resolving || status.isPending };
}
