import { connectionStatusTitle } from "@t3tools/client-runtime/connection";
import { msg, part, plural } from "gt-i18n";

import type { MessageResolver } from "../i18n/messages.ts";
import type { MenuItem } from "../ui/NavigationBar.tsx";

type Connection = Parameters<typeof connectionStatusTitle>[0];

/**
 * The thread header: buttons that fit, the overflow menu for the rest, and the subtitle, which
 * names the connection state while the environment is not connected.
 */
export function betterT3ThreadHeader(input: {
  readonly m: MessageResolver;
  readonly android: boolean;
  readonly compactHeader: boolean;
  readonly connection: Connection | undefined;
  readonly connected: boolean;
  readonly busy: string | null | undefined;
  readonly syncingMessages: boolean;
  readonly environmentLabel: string | undefined;
  readonly projectTitle: string;
  readonly showKnowledge: boolean;
  readonly showExtensions: boolean;
  readonly inspectorPreview: boolean;
  readonly hostPressureTitle: string | null;
  readonly devicePreviewCount: number;
  readonly browserTabCount: number;
  readonly hasCwd: boolean;
  readonly canUseInspectorColumn: boolean;
  readonly terminalMenuItems: ReadonlyArray<MenuItem>;
  readonly threadMenuItems: ReadonlyArray<MenuItem>;
  readonly onReconnect: () => void;
  readonly onKnowledge: () => void;
  readonly onExtensions: () => void;
  readonly onMaximize: () => void;
  readonly onHostPressure: () => void;
  readonly onDevices: () => void;
  readonly onBrowser: () => void;
  readonly onFiles: () => void;
  readonly onGit: () => void;
  readonly onTerminal: () => void;
  readonly onInspector: () => void;
}) {
  const { m, compactHeader, connection, devicePreviewCount, browserTabCount } = input;
  const headerActions: MenuItem[] = [];
  const overflow: MenuItem[] = [];
  const secondary = compactHeader ? overflow : headerActions;
  const statusLabel = connection ? connectionStatusTitle(connection, m) : m(msg("Offline"));
  const subtitle = !input.connected
    ? statusLabel
    : (input.busy ??
      (input.syncingMessages
        ? m(msg("Syncing messages…"))
        : input.environmentLabel !== undefined
          ? `${input.projectTitle} · ${input.environmentLabel}`
          : input.projectTitle));
  if (
    connection?.phase === "offline" ||
    connection?.phase === "error" ||
    connection?.phase === "available" ||
    (connection?.phase === "reconnecting" && !connection.awaitingApproval)
  ) {
    overflow.push({
      id: "thread-reconnect",
      title: m(msg("Reconnect")),
      subtitle: statusLabel,
      icon: "arrow.clockwise",
      onPress: input.onReconnect,
    });
  }
  if (input.showKnowledge) {
    secondary.push({
      id: "project-knowledge",
      title: m(msg("Project knowledge")),
      icon: "doc.text",
      onPress: input.onKnowledge,
    });
  }
  if (input.showExtensions) {
    // Android has no cube toolbar drawable and would show the entire label instead.
    (input.android ? overflow : secondary).push({
      id: "extensions",
      title: m(msg("Extensions")),
      icon: "cube",
      onPress: input.onExtensions,
    });
  }
  if (input.inspectorPreview) {
    headerActions.push({
      id: "maximize",
      title: m(msg("Expand")),
      icon: "arrow.up.left.and.arrow.down.right",
      onPress: input.onMaximize,
    });
  }
  if (input.hostPressureTitle !== null) {
    secondary.push({
      id: "host-pressure",
      title: input.hostPressureTitle,
      icon: "exclamationmark.triangle",
      onPress: input.onHostPressure,
    });
  }
  if (devicePreviewCount > 0 && !input.inspectorPreview) {
    secondary.push({
      id: "devices",
      title: m(
        msg`${plural({ count: devicePreviewCount }, { "=1": "View device", other: part`View ${{ count: devicePreviewCount }} devices` })}`,
      ),
      icon: "iphone",
      onPress: input.onDevices,
    });
  }
  if (browserTabCount > 0 && !input.inspectorPreview) {
    secondary.push({
      id: "browser",
      title: m(
        msg`${plural({ count: browserTabCount }, { "=1": "View browser", other: part`View ${{ count: browserTabCount }} browser tabs` })}`,
      ),
      icon: "globe",
      onPress: input.onBrowser,
    });
  }
  if (input.hasCwd && !input.inspectorPreview) {
    headerActions.push({
      id: "files",
      title: m(msg("Files")),
      icon: "folder",
      onPress: input.onFiles,
    });
    if (input.android) {
      headerActions.push({
        id: "git",
        title: m(msg({ context: "screen title" })`Git`),
        icon: "arrow.triangle.branch",
        onPress: input.onGit,
      });
      if (!compactHeader && input.terminalMenuItems.length > 0) {
        headerActions.push({
          id: "terminal",
          title: m(msg({ context: "screen title" })`Terminal`),
          icon: "terminal",
          onPress: input.onTerminal,
        });
      }
    }
  } else if (input.canUseInspectorColumn) {
    headerActions.push({
      id: "inspector",
      title: m(msg("Toggle inspector")),
      icon: "sidebar.right",
      onPress: input.onInspector,
    });
  }
  if (!input.inspectorPreview) {
    if (compactHeader) overflow.push(...input.terminalMenuItems);
    overflow.push(...input.threadMenuItems);
  }
  return { headerActions, overflow, statusLabel, subtitle };
}
