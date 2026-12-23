import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { type EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import type { ReactElement } from "react";
import { View } from "react-native";

import type { AppBarAction, AppBarMenu } from "../../components/ui/AppBar.types";
import { connectionTone } from "../../features/connection/connectionTone";
import { useRetryEnvironment } from "../../features/connection/useRetryEnvironment";
import { useThreadExtensions } from "../../features/extensions/ThreadExtensions";
import { useWorkspaceSettledContentWidth } from "../../features/layout/workspace-content-width";
import type { ThreadGitControlsProps } from "../../features/threads/ThreadGitControls";
import { requestTimelineControl } from "../../features/threads/timeline-controls";
import { useThreadHeaderPanels } from "../../features/threads/useThreadHeaderPanels";
import { useRemoteEnvironmentRuntime } from "../../state/use-remote-environment-registry";

/**
 * The fork's part of the thread header: the Conversation menu (reconnect, find, jump,
 * project knowledge, extensions, editor, panels), the connection dot and the sheets they open.
 */
export function useBetterT3ThreadHeader(props: {
  readonly environmentId: EnvironmentId;
  readonly title: string;
  readonly draft: boolean | undefined;
  readonly gitControls: ThreadGitControlsProps;
  readonly terminalMenu: AppBarMenu | null;
  readonly contentPaneWidth: number;
  readonly onOpenBrowserInspector: (() => void) | undefined;
  readonly onOpenProjectKnowledge: (() => void) | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const { environmentId, terminalMenu } = props;
  const runtime = useRemoteEnvironmentRuntime(environmentId);
  const onReconnectEnvironment = useRetryEnvironment();
  const state = runtime?.connectionState ?? "available";
  const connection = connectionTone(state, runtime?.connectionAwaitingApproval, m);
  const compact = (useWorkspaceSettledContentWidth() ?? props.contentPaneWidth) < 600;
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

  /** Upstream's toolbar actions without the editor, which moves into the Conversation menu. */
  const actions = (upstream: ReadonlyArray<AppBarAction>) =>
    upstream.filter((action) => action.overflowOnly !== true);

  /** Upstream's menus plus the Conversation menu; on narrow headers the terminal menu moves into it. */
  const menus = (
    upstreamMenus: ReadonlyArray<AppBarMenu>,
    upstreamActions: ReadonlyArray<AppBarAction>,
  ): AppBarMenu[] => {
    const editorAction = upstreamActions.find((action) => action.overflowOnly === true);
    const editor = editorAction
      ? {
          id: "open-in-devin",
          title: editorAction.accessibilityLabel,
          icon: "desktopcomputer",
          ...(editorAction.subtitle !== undefined ? { subtitle: editorAction.subtitle } : {}),
          ...(editorAction.disabled !== undefined ? { disabled: editorAction.disabled } : {}),
          onPress: editorAction.onPress,
        }
      : null;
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
    return [
      ...upstreamMenus.filter((menu) => !(groupTerminal && menu === terminalMenu)),
      ...(threadMenu ? [threadMenu] : []),
    ];
  };

  const statusAccessory = (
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
  );

  /** The header bar followed by the sheets its menu opens. */
  const frame = (bar: ReactElement) => (
    <>
      {bar}
      {panels.editor}
      {panels.panel}
      {extensions.sheet}
    </>
  );

  return { actions, menus, statusAccessory, frame };
}
