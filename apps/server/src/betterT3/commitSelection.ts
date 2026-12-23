import type { GitRunStackedActionInput } from "@t3tools/contracts";

interface CommitScope {
  readonly filePaths?: readonly string[] | undefined;
  readonly commitSelection?: GitRunStackedActionInput["commitSelection"];
}

/** The paths a commit takes. A selection decides over the older plain path list. */
export const paths = ({
  filePaths,
  commitSelection,
}: CommitScope): readonly string[] | undefined => {
  if (commitSelection === undefined) return filePaths;
  return commitSelection.mode === "paths" ? commitSelection.paths : undefined;
};

/** The stage step of a commit. A commit of the staged changes takes the index as it is. */
export const stageStep = (scope: CommitScope, options: { readonly unverified?: true }) => {
  if (scope.commitSelection?.mode === "staged") return {};
  const filePaths = paths(scope);
  return { stage: { ...(filePaths === undefined ? {} : { filePaths }), ...options } };
};
