import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { create } from "zustand";

/**
 * The branch of each chat on its way into a new worktree. Every branch picker of the chat shows
 * it, and the chat cannot send: a message sent now would still run in the old checkout.
 */
const useChatWorktreeMoveStore = create<{ readonly branches: Readonly<Record<string, string>> }>(
  () => ({ branches: {} }),
);

export function beginChatWorktreeMove(ref: ScopedThreadRef, branch: string): () => void {
  const key = scopedThreadKey(ref);
  useChatWorktreeMoveStore.setState(({ branches }) => ({
    branches: { ...branches, [key]: branch },
  }));
  return () =>
    useChatWorktreeMoveStore.setState(({ branches }) => {
      const { [key]: _finished, ...rest } = branches;
      return { branches: rest };
    });
}

/** Null while the chat stays where it is. */
export function useChatWorktreeMoveBranch(ref: ScopedThreadRef | null): string | null {
  return useChatWorktreeMoveStore(({ branches }) =>
    ref === null ? null : (branches[scopedThreadKey(ref)] ?? null),
  );
}
