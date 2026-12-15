import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  isWorktreeUsedByOtherChats,
  resolveBranchSelectionTarget,
} from "@t3tools/client-runtime/branch-target";
import { threadRuntimeHasInterruptibleRun } from "@t3tools/client-runtime/state/thread-execution";
import type { VcsRef } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useGT } from "gt-react-native";

import { ListSection } from "../../../components/ui/ListSection";
import { ListToggleRow } from "../../../components/ui/ListToggleRow";
import { useThreadShells } from "../../../state/entities";
import { mobilePreferencesAtom, updateMobilePreferencesAtom } from "../../../state/preferences";
import { useSelectedThreadWorktree } from "../../../state/use-selected-thread-worktree";
import { useThreadSelection } from "../../../state/use-thread-selection";

/** Whether branch picks move only this chat, instead of the checkout it shares with others. */
export function useOnlyThisChatBranch() {
  const { selectedThread, selectedThreadProject } = useThreadSelection();
  const { selectedThreadCwd, selectedThreadWorktreePath } = useSelectedThreadWorktree();
  const preferences = useAtomValue(mobilePreferencesAtom);
  const threads = useThreadShells();
  // A project that tracks several repositories works in a task folder, not in one worktree.
  const offered =
    selectedThreadProject !== null && (selectedThreadProject.trackedFolders?.length ?? 0) === 0;
  const enabled =
    offered &&
    AsyncResult.isSuccess(preferences) &&
    preferences.value.branchPicksOnlyThisChat === true;
  const activeWorktreeShared =
    enabled &&
    isWorktreeUsedByOtherChats({
      threads: threads.filter((thread) => thread.environmentId === selectedThread?.environmentId),
      threadId: selectedThread?.id,
      worktreePath: selectedThreadWorktreePath,
    });

  return {
    offered,
    enabled,
    /** A chat cannot leave its checkout while a turn runs in it. */
    moveBlocked: threadRuntimeHasInterruptibleRun(selectedThread?.runtime),
    /** The checkout a pick moves the chat to; null when it switches the checkout the chat is in. */
    moveFor: (branch: VcsRef) => {
      if (
        !enabled ||
        selectedThreadProject === null ||
        branch.current ||
        branch.worktreePath === selectedThreadCwd
      )
        return null;
      const target = resolveBranchSelectionTarget({
        activeProjectCwd: selectedThreadProject.workspaceRoot,
        activeWorktreePath: selectedThreadWorktreePath,
        onlyThisChat: true,
        activeWorktreeShared,
        refName: branch,
      });
      return target.staysInActiveCheckout ? null : target;
    },
  };
}

export function OnlyThisChatBranchSection(props: {
  readonly branchPicks: Pick<
    ReturnType<typeof useOnlyThisChatBranch>,
    "offered" | "enabled" | "moveBlocked"
  >;
  readonly disabled: boolean;
}) {
  const gt = useGT();
  const updatePreferences = useAtomSet(updateMobilePreferencesAtom);
  const { offered, enabled, moveBlocked } = props.branchPicks;
  if (!offered) return null;
  return (
    <ListSection
      footer={
        enabled && moveBlocked
          ? gt`Stop the current turn to switch worktrees.`
          : gt`Opens the branch in its own worktree for this chat. Other chats and the project folder keep their branch.`
      }
    >
      <ListToggleRow
        label={gt`Only for this chat`}
        value={enabled}
        disabled={props.disabled}
        onValueChange={(branchPicksOnlyThisChat) => updatePreferences({ branchPicksOnlyThisChat })}
      />
    </ListSection>
  );
}
