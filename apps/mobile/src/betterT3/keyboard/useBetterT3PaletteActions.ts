import { AuthOrchestrationOperateScope } from "@t3tools/contracts";
import { useMemo } from "react";

import type { CommandPaletteItem } from "../../features/keyboard/commandPaletteItems";
import {
  getRegisteredHardwareKeyboardCommands,
  type HardwareKeyboardCommand,
  type parseActiveThreadPath,
} from "../../features/keyboard/hardwareKeyboardCommands";
import { palettePromptLink } from "../../features/keyboard/palettePromptLink";
import { requestProjectContentSearch } from "../../features/keyboard/ProjectContentSearchSheet";
import type { useSelectWorkspaceTab } from "../../features/layout/workspace/useSelectWorkspaceTab";
import { useNewTaskFlow } from "../../features/threads/new-task-flow-provider";
import { copyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { useMobileInterfaceTranslator } from "../../localization/useMobileInterfaceTranslator";
import { useActiveNewTask } from "../../state/active-new-task";
import { type useProjects, useServerConfigs, type useThreadShell } from "../../state/entities";
import { projectEnvironment } from "../../state/projects";
import { readEnvironmentScope, useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { useComposerDraft } from "../../state/use-composer-drafts";

/** The fork's command palette actions and the project they act on. */
export function useBetterT3PaletteActions(props: {
  readonly activeThread: ReturnType<typeof useThreadShell>;
  readonly activeThreadRef: ReturnType<typeof parseActiveThreadPath>;
  readonly projects: ReturnType<typeof useProjects>;
  readonly navigation: {
    navigate(
      name: "ThreadPullRequests",
      params: { readonly environmentId: string; readonly threadId: string },
    ): void;
  };
  readonly selectTab: ReturnType<typeof useSelectWorkspaceTab>;
  readonly runCommand: (command: HardwareKeyboardCommand) => void;
}) {
  const { activeThread, activeThreadRef, navigation, selectTab, runCommand } = props;
  const translator = useMobileInterfaceTranslator();
  const canCycleComposerMode = getRegisteredHardwareKeyboardCommands().has("cycleComposerMode");
  const serverConfigs = useServerConfigs();
  const newTaskFlow = useNewTaskFlow();
  const activeNewTask = useActiveNewTask();
  const activeProject = activeThread
    ? props.projects.find(
        (project) =>
          project.environmentId === activeThread.environmentId &&
          project.id === activeThread.projectId,
      )
    : activeNewTask
      ? newTaskFlow.selectedProject
      : null;
  const draft = useComposerDraft(
    activeThreadRef
      ? scopedThreadKey(activeThreadRef.environmentId, activeThreadRef.threadId)
      : activeNewTask
        ? newTaskFlow.draftKey
        : null,
  );
  const canPinProject =
    useEnvironmentScope(activeProject?.environmentId ?? null, AuthOrchestrationOperateScope) &&
    activeProject !== null &&
    activeProject !== undefined &&
    serverConfigs.get(activeProject.environmentId)?.environment.capabilities.projectOrganization ===
      true;
  const updateProject = useAtomCommand(projectEnvironment.update);
  const promptLinkInput = {
    prompt: draft.text,
    project: activeProject,
    modelSelection: draft.modelSelection ?? activeThread?.modelSelection,
    providers: activeProject
      ? (serverConfigs.get(activeProject.environmentId)?.providers ?? [])
      : [],
    withContext: false,
  };
  const plainPromptLink = palettePromptLink(promptLinkInput);
  const contextPromptLink = palettePromptLink({ ...promptLinkInput, withContext: true });
  const actions = useMemo(() => {
    const actions: CommandPaletteItem[] = [];
    actions.push({
      key: "projectContents",
      kind: "action",
      title: translator.message("mobile.home.searchContents"),
      searchTerms: ["repository", "files", "regex", "grep", "content"],
      run: () =>
        requestProjectContentSearch(
          activeProject ?? undefined,
          activeThread?.worktreePath ?? undefined,
        ),
    });
    actions.push({
      key: "pullRequests",
      kind: "action",
      title: translator.message("mobile.navigation.prs"),
      searchTerms: ["pull requests", "merge requests", "reviews", "github", "gitlab"],
      run: () => selectTab("pullRequests"),
    });
    if (activeProject && canPinProject)
      actions.push({
        key: "pinProject",
        kind: "action",
        title: translator.message(
          activeProject.pinnedAt == null
            ? "sidebar.project.menu.pin"
            : "sidebar.project.menu.unpin",
        ),
        detail: activeProject.title,
        searchTerms: ["project", "pin", "favorite"],
        run: () => {
          if (readEnvironmentScope(activeProject.environmentId, AuthOrchestrationOperateScope))
            void updateProject({
              environmentId: activeProject.environmentId,
              input: { projectId: activeProject.id, pinned: activeProject.pinnedAt == null },
            });
        },
      });
    if (plainPromptLink)
      actions.push({
        key: "copyPromptLink",
        kind: "action",
        title: translator.message("mobile.ui.copyPromptLink"),
        searchTerms: ["prompt", "copy", "link", "share"],
        run: () => copyTextWithHaptic(plainPromptLink),
      });
    if (contextPromptLink)
      actions.push({
        key: "copyPromptContext",
        kind: "action",
        title: translator.message("mobile.home.copyPromptContext"),
        searchTerms: ["prompt", "copy", "link", "repository", "model"],
        run: () => copyTextWithHaptic(contextPromptLink),
      });
    if (
      activeThreadRef &&
      (activeThread?.pullRequests?.length ||
        activeThread?.linkedPullRequest ||
        activeThread?.branchPullRequest)
    )
      actions.push({
        key: "threadPullRequests",
        kind: "action",
        title: translator.message("mobile.navigation.prs"),
        detail: activeThread?.title,
        searchTerms: ["thread", "pull requests", "review"],
        run: () =>
          navigation.navigate("ThreadPullRequests", {
            environmentId: activeThreadRef.environmentId,
            threadId: activeThreadRef.threadId,
          }),
      });
    if (canCycleComposerMode) {
      actions.push({
        key: "cycleComposerMode",
        kind: "action",
        title: translator.message("chat.deepPlan.modeLabel", {
          mode: [
            translator.message("chat.composer.interaction.build"),
            translator.message("chat.composer.mode.plan"),
            translator.message("chat.deepPlan.label"),
            translator.message("chat.composer.mode.chat"),
          ].join(" / "),
        }),
        searchTerms: ["chat", "plan", "deep plan", "build", "mode", "shift tab"],
        run: () => runCommand("cycleComposerMode"),
      });
    }
    return actions;
  }, [
    selectTab,
    activeProject,
    canPinProject,
    updateProject,
    plainPromptLink,
    contextPromptLink,
    activeThread,
    activeThreadRef,
    canCycleComposerMode,
    navigation,
    runCommand,
    translator,
  ]);
  return { activeProject, actions };
}
