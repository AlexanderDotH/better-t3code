import { isListedThreadLineage, type ThreadId, type VcsRef } from "@t3tools/contracts";
import { workspaceRelativeFilePath } from "@t3tools/shared/path";

import type { EnvironmentThreadShell } from "./state/models.ts";

export type BranchSelectionTarget = ReturnType<typeof resolveBranchSelectionTarget>;

export function resolveBranchSelectionTarget(input: {
  activeProjectCwd: string;
  activeProjectCheckoutRoot?: string | undefined;
  activeWorktreePath: string | null;
  /** Moves the chat instead of a checkout that other chats work in. */
  onlyThisChat?: boolean | undefined;
  /** Other chats work in `activeWorktreePath` too. */
  activeWorktreeShared?: boolean | undefined;
  refName: Pick<VcsRef, "isDefault" | "worktreePath">;
}): {
  checkoutCwd: string;
  nextWorktreePath: string | null;
  reuseExistingWorktree: boolean;
  staysInActiveCheckout: boolean;
  /** The branch first needs a worktree, whose path only the server knows. */
  createsWorktree: boolean;
} {
  const { activeProjectCwd, activeWorktreePath, refName } = input;

  if (refName.worktreePath) {
    // Until the project's checkout root loads, a checkout containing the project counts as its own.
    const isProjectCheckout =
      input.activeProjectCheckoutRoot === undefined
        ? workspaceRelativeFilePath(activeProjectCwd, refName.worktreePath) !== null
        : workspaceRelativeFilePath(input.activeProjectCheckoutRoot, refName.worktreePath) === ".";
    const nextWorktreePath = isProjectCheckout ? null : refName.worktreePath;
    return {
      checkoutCwd: refName.worktreePath,
      nextWorktreePath,
      reuseExistingWorktree: true,
      // Listed refs can predate a checkout made outside the picker, so only Git can confirm this one.
      staysInActiveCheckout: nextWorktreePath === activeWorktreePath,
      createsWorktree: false,
    };
  }

  const createsWorktree =
    input.onlyThisChat === true &&
    (activeWorktreePath === null || input.activeWorktreeShared === true);
  const nextWorktreePath =
    activeWorktreePath !== null && refName.isDefault && !input.onlyThisChat
      ? null
      : activeWorktreePath;

  return {
    checkoutCwd: nextWorktreePath ?? activeProjectCwd,
    nextWorktreePath,
    reuseExistingWorktree: false,
    staysInActiveCheckout: !createsWorktree && nextWorktreePath === activeWorktreePath,
    createsWorktree,
  };
}

/** Subagents and side chats follow the chat they belong to, so only listed chats share a worktree. */
export function isWorktreeUsedByOtherChats(input: {
  threads: ReadonlyArray<
    Pick<EnvironmentThreadShell, "id" | "worktreePath" | "archivedAt" | "lineage">
  >;
  threadId: ThreadId | undefined;
  worktreePath: string | null;
}): boolean {
  return (
    input.worktreePath !== null &&
    input.threads.some(
      (thread) =>
        thread.id !== input.threadId &&
        thread.worktreePath === input.worktreePath &&
        thread.archivedAt === null &&
        isListedThreadLineage(thread.lineage),
    )
  );
}
