import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { useThreadExtensions } from "../extensions/ThreadExtensions";
import { ThreadId } from "@t3tools/contracts";
import { requestTimelineControl } from "./timeline-controls";
import { useThreadHeaderPanels } from "./useThreadHeaderPanels";
import { useGT, useMessages } from "gt-react-native";
import { useAtomValue } from "@effect/atom-react";
import { AuthOrchestrationOperateScope, EnvironmentId } from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";

import * as Dialog from "../../components/ui/Dialog";
import { serverEnvironment } from "../../state/server";
import { shellEnvironment } from "../../state/shell";
import { readEnvironmentScope, useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";

import { AppBar } from "../../components/ui/AppBar";
import type { AppBarAction, AppBarMenu } from "../../components/ui/AppBar.types";
import {
  useAdaptiveWorkspaceLayout,
  useWorkspacePaneState,
} from "../layout/AdaptiveWorkspaceLayout";
import type { ThreadInspectorMode } from "./thread-inspector-navigation";
import { useWorkspaceBackNavigation } from "../layout/workspace/useAndroidWorkspaceNavigation";
import {
  threadTerminalMenu,
  useThreadGitMenuDefinition,
  type ThreadGitControlsProps,
} from "./ThreadGitControls";

export function ThreadHeader(props: {
  readonly title: string;
  readonly subtitle: string;
  readonly subtitleAccent?: boolean;
  readonly gitControls: ThreadGitControlsProps;
  readonly onReturnToThread?: () => void;
  readonly draft?: boolean;
  readonly hasThreadCwd: boolean;
  readonly cwd: string | null;
  readonly inspectorMode: ThreadInspectorMode | null;
  readonly onOpenFilesInspector: () => void;
  readonly onOpenProjectKnowledge?: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const goBack = useWorkspaceBackNavigation();
  const { toggleAuxiliaryPane } = useAdaptiveWorkspaceLayout();
  const { panes } = useWorkspacePaneState();
  const gitMenu = useThreadGitMenuDefinition(props.gitControls);
  const terminalMenu = threadTerminalMenu(props.gitControls, m);
  const environmentId = EnvironmentId.make(String(props.gitControls.environmentId));
  const serverConfig = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const openInEditor = useAtomCommand(shellEnvironment.openInEditor, { reportFailure: false });
  const filesVisible = props.inspectorMode === "files" && panes.auxiliaryPaneVisible;
  const actions: AppBarAction[] = props.hasThreadCwd
    ? [
        {
          accessibilityLabel: filesVisible ? gt`Close files` : gt`Open files`,
          icon: "folder",
          selected: filesVisible,
          disabled: !props.gitControls.canOpenFiles,
          separateBackground: false,
          onPress: filesVisible ? toggleAuxiliaryPane : props.onOpenFilesInspector,
        },
      ]
    : [];
  if (props.cwd && serverConfig?.availableEditors.includes("devin")) {
    actions.push({
      accessibilityLabel: gt`Open in ${{ editor: "Devin" }}`,
      icon: "desktopcomputer",
      subtitle: serverConfig.environment.label,
      overflowOnly: true,
      disabled: !canOperate,
      onPress: async () => {
        if (!props.cwd || !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope))
          return;
        const result = await openInEditor({
          environmentId,
          input: { cwd: props.cwd, editor: "devin" },
        });
        if (AsyncResult.isFailure(result)) {
          Dialog.alert(gt`Open in ${{ editor: "Devin" }}`, String(Cause.squash(result.cause)));
        }
      },
    });
  }
  const threadRef =
    !props.draft && props.gitControls.hasThread !== false && String(props.gitControls.threadId)
      ? scopeThreadRef(environmentId, ThreadId.make(String(props.gitControls.threadId)))
      : null;
  const panels = useThreadHeaderPanels(threadRef, props.title);
  const extensions = useThreadExtensions(
    threadRef,
    props.gitControls.canOpenTerminal ? props.gitControls.onOpenNewTerminal : undefined,
  );
  const threadMenu: AppBarMenu | null = threadRef
    ? {
        title: gt`Conversation`,
        icon: "ellipsis",
        separateBackground: false,
        items: [
          {
            id: "find-thread-messages",
            title: gt`Find in conversation`,
            icon: "magnifyingglass",
            onPress: () =>
              requestTimelineControl(`${threadRef.environmentId}:${threadRef.threadId}`, "find"),
          },
          {
            id: "jump-thread-messages",
            title: gt`Jump to message`,
            icon: "list.bullet",
            onPress: () =>
              requestTimelineControl(
                `${threadRef.environmentId}:${threadRef.threadId}`,
                "jump-list",
              ),
          },
          ...(props.onOpenProjectKnowledge
            ? [
                {
                  id: "project-knowledge",
                  title: gt`Project knowledge`,
                  icon: "doc.text" as const,
                  onPress: props.onOpenProjectKnowledge,
                },
              ]
            : []),
          ...extensions.items,
          ...panels.items,
        ],
      }
    : null;
  const menus = [gitMenu, terminalMenu, threadMenu].filter(
    (menu): menu is AppBarMenu => menu !== null,
  );

  const compactMenu: AppBarMenu | null =
    extensions.accessory && threadMenu
      ? {
          ...threadMenu,
          items: [
            ...menus
              .filter((menu) => menu !== threadMenu)
              .map((menu) => ({
                id: menu.title,
                title: menu.title,
                icon: typeof menu.icon === "string" ? menu.icon : menu.icon.ios,
                items: menu.items,
              })),
            ...threadMenu.items,
          ],
        }
      : null;
  return (
    <>
      <AppBar
        title={props.title}
        subtitle={props.subtitle}
        subtitleAccent={props.subtitleAccent}
        onBackToList={goBack}
        backInSplitView={
          props.onReturnToThread
            ? {
                accessibilityLabel: gt`Return to chat`,
                icon: "chevron.left",
                onPress: props.onReturnToThread,
              }
            : undefined
        }
        actions={actions}
        menus={compactMenu ? [compactMenu] : menus}
        statusAccessory={extensions.accessory}
        hideBottomBorder
      />
      {panels.editor}
      {panels.panel}
      {extensions.sheet}
    </>
  );
}
