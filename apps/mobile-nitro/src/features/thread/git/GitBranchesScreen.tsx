import { useAtomValue } from "@effect/atom-react";
import {
  isWorktreeUsedByOtherChats,
  resolveBranchSelectionTarget,
} from "@t3tools/client-runtime/branch-target";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { threadRuntimeHasInterruptibleRun } from "@t3tools/client-runtime/state/thread-execution";
import { trimAsciiWhitespace, type VcsRef } from "@t3tools/contracts";
import { sanitizeFeatureBranchName } from "@t3tools/shared/git";
import { Atom, AsyncResult } from "effect/reactivity";
import { msg } from "gt-i18n";
import { useEffect, useMemo, useState } from "react";
import { type StackNavigationProp, useNavigation, useRoute } from "nitro-ui-navigation";
import { View } from "nitro-ui-renderer";

import { useMessages } from "../../../i18n/messages.ts";
import type { DetailRoutes } from "../../../routes.ts";
import { preferencesAtom, savePreferences } from "../../../state/preferences.ts";
import { appAtomRegistry } from "../../../state/registry.ts";
import { environmentThreadShells } from "../../../state/threads.ts";
import { vcsEnvironment } from "../../../state/vcs.ts";
import { Button } from "../../../ui/Button.tsx";
import { GroupedSection } from "../../../ui/Grouped.tsx";
import { NavigationBar } from "../../../ui/NavigationBar.tsx";
import { ScrollPage } from "../../../ui/ScrollPage.tsx";
import { useTheme } from "../../../ui/theme.ts";
import { dismissKeyboard } from "../../../ui/uikit.ts";
import { ChoiceRow, FieldRow, ToggleRow } from "../../settings/controls.tsx";
import {
  checkoutThreadBranch,
  createThreadBranch,
  createThreadWorktree,
  moveThreadToBranch,
  returnToThread,
  useThreadGit,
} from "./threadGit.ts";

const PAGE_SIZE = 100;
const NO_PAGES = Atom.make<ReadonlyArray<AsyncResult.AsyncResult<unknown, unknown>>>([]);

/** apps/mobile's GitBranchesSheet: a new branch, a new worktree, or an existing local branch. */
export function GitBranchesScreen() {
  const theme = useTheme();
  const m = useMessages();
  const navigation = useNavigation<StackNavigationProp<DetailRoutes>>();
  const params = useRoute().params as DetailRoutes["GitBranches"];
  const [threadRef] = useState(() => ({
    environmentId: params.environmentId,
    threadId: params.threadId,
  }));
  const git = useThreadGit(threadRef);
  const { target } = git;
  const cwd = target?.cwd ?? null;
  const busy = git.operationLabel !== null;
  const allowed = git.canChangeBranch && !busy && target !== null;

  // Like apps/mobile's picker, a quick local status read so checkouts see current worktrees.
  useEffect(() => {
    if (cwd === null) return;
    void runAtomCommand(
      appAtomRegistry,
      vcsEnvironment.refreshLocalStatusForPicker,
      { environmentId: threadRef.environmentId, input: { cwd } },
      { reportFailure: false },
    );
  }, [cwd, threadRef.environmentId]);

  const [cursors, setCursors] = useState<ReadonlyArray<number | undefined>>([undefined]);
  const pagesAtom = useMemo(
    () =>
      cwd === null
        ? NO_PAGES
        : Atom.make((get) =>
            cursors.map((cursor) =>
              get(
                vcsEnvironment.listRefs({
                  environmentId: threadRef.environmentId,
                  input: {
                    cwd,
                    refKind: "local",
                    limit: PAGE_SIZE,
                    ...(cursor === undefined ? {} : { cursor }),
                  },
                }),
              ),
            ),
          ),
    [cursors, cwd, threadRef.environmentId],
  );
  const pages = useAtomValue(pagesAtom).flatMap((result) => {
    const page = AsyncResult.getOrElse(result, () => null) as {
      readonly refs: ReadonlyArray<VcsRef>;
      readonly nextCursor: number | null;
    } | null;
    return page === null ? [] : [page];
  });
  const seen = new Map<string, VcsRef>();
  for (const page of pages) for (const ref of page.refs) if (!ref.isRemote) seen.set(ref.name, ref);
  const branches = [...seen.values()];
  const nextCursor = pages.at(-1)?.nextCursor ?? null;
  const loading = pages.length === 0;

  const currentBranch = git.status?.refName ?? target?.branch ?? null;
  const [newBranch, setNewBranch] = useState("");
  const [baseOverride, setBaseOverride] = useState<string | null>(null);
  const worktreeBaseBranch = baseOverride ?? currentBranch ?? "main";
  const baseBranch = trimAsciiWhitespace(worktreeBaseBranch);
  const [worktreeBranch, setWorktreeBranch] = useState("");

  const onlyThisChat =
    useAtomValue(preferencesAtom).branchPicksOnlyThisChat && !git.tracksRepositories;
  const threads = useAtomValue(environmentThreadShells.threadShellsAtom);
  const activeWorktreeShared =
    onlyThisChat &&
    target !== null &&
    isWorktreeUsedByOtherChats({
      threads: threads.filter((thread) => thread.environmentId === threadRef.environmentId),
      threadId: threadRef.threadId,
      worktreePath: target.worktreePath,
    });
  const turnRunning = threadRuntimeHasInterruptibleRun(git.shell?.runtime);
  /** The checkout a pick moves the chat to; null when it switches the checkout the chat is in. */
  const chatMove = (branch: VcsRef) => {
    if (!onlyThisChat || target === null || branch.current || branch.worktreePath === cwd)
      return null;
    const selection = resolveBranchSelectionTarget({
      activeProjectCwd: target.workspaceRoot,
      activeWorktreePath: target.worktreePath,
      onlyThisChat,
      activeWorktreeShared,
      refName: branch,
    });
    return selection.staysInActiveCheckout ? null : selection;
  };

  const finish = (result: unknown) => {
    if (result !== null) returnToThread(navigation, threadRef);
  };

  return (
    <View layout={{ flex: 1 }} style={{ background: theme.screen }}>
      <NavigationBar title={{ text: m(msg("Branches & worktrees")) }} />
      <ScrollPage gap={24} paddingTop={16} paddingBottom={24} paddingHorizontal={16}>
        <View key="branch" layout={{ gap: 12 }}>
          <GroupedSection title={m(msg("New branch"))}>
            <FieldRow placeholder="feature/mobile-polish" defaultValue="" onChange={setNewBranch} />
          </GroupedSection>
          <Button
            label={m(msg("Create & checkout"))}
            icon="plus"
            tone="primary"
            fullWidth
            disabled={!allowed || newBranch.trim().length === 0}
            onPress={() => {
              const branch = sanitizeFeatureBranchName(newBranch.trim());
              if (branch.length === 0 || target === null) return;
              dismissKeyboard();
              void createThreadBranch(target, branch).then(finish);
            }}
          />
        </View>
        <View key="worktree" layout={{ gap: 12 }}>
          <GroupedSection title={m(msg("New worktree"))}>
            <FieldRow
              key={currentBranch ?? ""}
              placeholder="main"
              defaultValue={worktreeBaseBranch}
              onChange={setBaseOverride}
            />
            <FieldRow
              placeholder="feature/mobile-thread"
              defaultValue=""
              onChange={setWorktreeBranch}
            />
          </GroupedSection>
          <Button
            label={m(msg("Create worktree"))}
            icon="square.split.2x1"
            tone="primary"
            fullWidth
            disabled={!allowed || baseBranch.length === 0 || worktreeBranch.trim().length === 0}
            onPress={() => {
              const newBranch = worktreeBranch.trim();
              if (target === null || baseBranch.length === 0 || newBranch.length === 0) return;
              dismissKeyboard();
              void createThreadWorktree(target, {
                baseBranch,
                newBranch,
              }).then(finish);
            }}
          />
        </View>
        {git.tracksRepositories ? null : (
          <GroupedSection
            key="only-this-chat"
            footer={
              onlyThisChat && turnRunning
                ? m(msg("Stop the current turn to switch worktrees."))
                : m(
                    msg(
                      "Opens the branch in its own worktree for this chat. Other chats and the project folder keep their branch.",
                    ),
                  )
            }
          >
            <ToggleRow
              title={m(msg("Only for this chat"))}
              value={onlyThisChat}
              disabled={!git.canChangeBranch}
              onChange={(branchPicksOnlyThisChat) =>
                void savePreferences({ branchPicksOnlyThisChat })
              }
            />
          </GroupedSection>
        )}
        <GroupedSection
          key="existing"
          title={m(msg("Existing branches"))}
          {...(loading
            ? { footer: m(msg("Loading branches...")) }
            : branches.length === 0
              ? { footer: m(msg("No local branches found.")) }
              : {})}
        >
          {branches.map((branch) => {
            const elsewhere = branch.worktreePath !== null && branch.worktreePath !== cwd;
            const move = chatMove(branch);
            return (
              <ChoiceRow
                key={branch.name}
                title={branch.name}
                description={
                  branch.worktreePath
                    ? elsewhere
                      ? m(msg("Checked out in another worktree"))
                      : m(msg("Checked out in this thread"))
                    : branch.isDefault
                      ? m(msg("Default branch"))
                      : m(msg("Local branch"))
                }
                selected={branch.current}
                disabled={!allowed || (move === null ? elsewhere : turnRunning)}
                onPress={() => {
                  if (target === null) return;
                  void (
                    move === null
                      ? checkoutThreadBranch(target, branch.name)
                      : moveThreadToBranch(target, branch.name, move)
                  ).then(finish);
                }}
              />
            );
          })}
        </GroupedSection>
        {nextCursor === null ? null : (
          <Button
            key="more"
            label={m(msg("Load more"))}
            icon="arrow.down.circle"
            fullWidth
            onPress={() => setCursors((current) => [...current, nextCursor])}
          />
        )}
      </ScrollPage>
    </View>
  );
}
