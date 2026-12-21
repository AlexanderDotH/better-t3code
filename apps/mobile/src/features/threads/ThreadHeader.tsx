import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { View } from "react-native";
import { connectionTone } from "../connection/connectionTone";
import { useRemoteEnvironmentRuntime } from "../../state/use-remote-environment-registry";
import { useRetryEnvironment } from "../connection/useRetryEnvironment";
import { useWorkspaceSettledContentWidth } from "../layout/workspace-content-width";
import { useThreadExtensions } from "../extensions/ThreadExtensions";
import { ThreadId } from "@t3tools/contracts";
import { requestTimelineControl } from "./timeline-controls";
import { useThreadHeaderPanels } from "./useThreadHeaderPanels";
import { useGT, useMessages } from "gt-react-native";
import { AuthOrchestrationOperateScope, EnvironmentId } from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";

import * as Dialog from "../../components/ui/Dialog";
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
  readonly onOpenBrowserInspector?: () => void;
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
  const runtime = useRemoteEnvironmentRuntime(environmentId);
  const onReconnectEnvironment = useRetryEnvironment();
  const state = runtime?.connectionState ?? "available";
  const connection = connectionTone(state, runtime?.connectionAwaitingApproval, m);
  const compact = (useWorkspaceSettledContentWidth() ?? panes.contentPaneWidth) < 600;
  const serverConfig = runtime?.serverConfig;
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
  const editor =
    props.cwd && serverConfig?.availableEditors.includes("devin")
      ? {
          id: "open-in-devin",
          title: gt`Open in ${{ editor: "Devin" }}`,
          icon: "desktopcomputer",
          subtitle: serverConfig.environment.label,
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
        }
      : null;
  const threadRef =
    !props.draft && props.gitControls.hasThread !== false && String(props.gitControls.threadId)
      ? scopeThreadRef(environmentId, ThreadId.make(String(props.gitControls.threadId)))
      : null;
  const panels = useThreadHeaderPanels(threadRef, props.title, props.onOpenBrowserInspector);
  const extensions = useThreadExtensions(
    threadRef,
    props.gitControls.canOpenTerminal ? props.gitControls.onOpenNewTerminal : undefined,
    compact,
  );
  const groupTerminal = compact && terminalMenu !== null;
  const canRetry =
    state === "offline" ||
    state === "error" ||
    state === "available" ||
    (state === "reconnecting" && !runtime?.connectionAwaitingApproval);
  const threadMenu: AppBarMenu | null =
    threadRef || editor || canRetry || groupTerminal
      ? {
          title: threadRef ? gt`Conversation` : gt`More actions`,
          icon: "ellipsis",
          separateBackground: false,
          items: [
            ...(canRetry
              ? [
                  {
                    id: "thread-reconnect",
                    title: gt`Reconnect`,
                    subtitle: connection.label,
                    icon: "arrow.clockwise",
                    onPress: () => onReconnectEnvironment(environmentId),
                  },
                ]
              : []),
            ...(groupTerminal
              ? [
                  {
                    id: "thread-terminal",
                    title: terminalMenu.title,
                    icon: "terminal",
                    items: terminalMenu.items,
                  },
                ]
              : []),
            ...(threadRef
              ? [
                  {
                    id: "find-thread-messages",
                    title: gt`Find in conversation`,
                    icon: "magnifyingglass",
                    onPress: () =>
                      requestTimelineControl(
                        `${threadRef.environmentId}:${threadRef.threadId}`,
                        "find",
                      ),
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
                ]
              : []),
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
            ...(editor ? [editor] : []),
            ...panels.items,
          ],
        }
      : null;
  const menus = [gitMenu, groupTerminal ? null : terminalMenu, threadMenu].filter(
    (menu): menu is AppBarMenu => menu !== null,
  );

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
        menus={menus}
        statusAccessory={
          <View className="flex-row items-center">
            {extensions.accessory}
            <View
              accessible
              accessibilityLabel={connection.label}
              accessibilityLiveRegion="polite"
              className="w-4 items-center"
            >
              <View
                className={
                  state === "connected"
                    ? "size-2 rounded-full bg-adaptive-emerald-600-400"
                    : state === "offline" || state === "error" || state === "unsupported"
                      ? "size-2 rounded-full bg-adaptive-rose-600-400"
                      : "size-2 rounded-full bg-adaptive-sky-600-400"
                }
              />
            </View>
          </View>
        }
        hideBottomBorder
      />
      {panels.editor}
      {panels.panel}
      {extensions.sheet}
    </>
  );
}
