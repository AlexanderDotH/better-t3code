import type { ThreadGitRepository } from "@t3tools/client-runtime/state/thread-repositories";

export function resolveThreadGitCheckout(input: {
  readonly repositories: ReadonlyArray<ThreadGitRepository>;
  readonly repositoryPath: string | null;
  readonly listingPending: boolean;
  readonly threadFolderIsRepo: boolean;
  readonly threadCwd: string | null;
}) {
  const savedRepository = input.repositories.find(
    (repository) => repository.repositoryPath === input.repositoryPath,
  );
  const resolving =
    input.repositoryPath !== null && savedRepository === undefined && input.listingPending;
  const repository =
    savedRepository ?? (input.threadFolderIsRepo ? null : (input.repositories[0] ?? null));
  return {
    cwd: resolving ? null : (repository?.cwd ?? input.threadCwd),
    repository,
    resolving,
    isGitRepo: input.threadFolderIsRepo || repository !== null,
  };
}
