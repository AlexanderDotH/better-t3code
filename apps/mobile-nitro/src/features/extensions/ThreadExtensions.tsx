import { useAtomValue } from "@effect/atom-react";
import {
  extensionMobileDocument,
  extensionAgentPrompt,
  extensionSteps,
  extensionViewResult,
  parseExtensionAction,
} from "@t3tools/client-runtime/state/extensions";
import type { ExtensionPackage, ExtensionStatus, ScopedThreadRef } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { msg } from "gt-i18n";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { type StackNavigationProp, useNavigation } from "nitro-ui-navigation";
import { Text, View } from "nitro-ui-renderer";

import { useMessages } from "../../i18n/messages.ts";
import { copyText, openUrl, randomUUID } from "../../platform/native.ts";
import type { DetailRoutes } from "../../routes.ts";
import { sendExtensionCommand, useExtensions } from "../../state/extensions.ts";
import { sendMessage } from "../../state/threads.ts";
import { Button } from "../../ui/Button.tsx";
import { GroupedSection } from "../../ui/Grouped.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { Pressable } from "../../ui/Pressable.tsx";
import { useSafeArea } from "../../ui/safeArea.ts";
import { useTheme } from "../../ui/theme.ts";
import { confirmAction, confirmAlert, prompt, showAlert } from "../../ui/uikit.ts";
import { type PostToPage, WebView } from "../../ui/WebView.tsx";
import { ActionRow, TextBlock } from "../settings/controls.tsx";
import { useHtmlRenderTheme } from "../thread/htmlRenderTheme.ts";

function Steps({
  status,
  summary,
}: {
  readonly status: ExtensionStatus;
  readonly summary?: boolean;
}) {
  const theme = useTheme();
  const { chips, finished, unfinished, current } = extensionSteps(status.steps);
  if (summary && !chips)
    return unfinished ? (
      <Text
        fontSize={12}
        fontWeight="medium"
        color={current?.state === "failed" ? theme.danger : theme.muted}
      >
        {`${finished}/${finished + unfinished}`}
      </Text>
    ) : null;
  return status.steps?.map((step) => (
    <Text
      key={step.label}
      fontSize={12}
      fontWeight="medium"
      color={
        step.state === "failed"
          ? theme.danger
          : step.state === "done"
            ? theme.online
            : step.state === "active"
              ? theme.primary
              : theme.muted
      }
    >
      {step.label + (chips ? "" : "  ")}
      {step.state === "done"
        ? "✓"
        : step.state === "failed"
          ? "!"
          : step.state === "skipped"
            ? "–"
            : step.state === "active"
              ? "●"
              : "○"}
    </Text>
  ));
}

export function ThreadExtensionChips({
  threadRef,
  slot,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly slot: "chat.header" | "chat.composer";
}) {
  const { subscription } = useExtensions(threadRef.environmentId, threadRef.threadId);
  const snapshot = useAtomValue(subscription);
  const theme = useTheme();
  const navigation = useNavigation<StackNavigationProp<DetailRoutes>>();
  const m = useMessages();
  if (!AsyncResult.isSuccess(snapshot)) return null;
  const { statuses, packages } = snapshot.value;
  const entries = statuses.flatMap((status) => {
    const pkg = packages.find((item) => item.name === status.name);
    if (
      !pkg ||
      !status.active ||
      (!pkg.manifest.contributes.includes(slot) && !(status.pending && slot === "chat.header"))
    )
      return [];
    return [{ status, pkg }];
  });
  if (entries.length === 0) return null;
  return (
    <ChipRow header={slot === "chat.header"}>
      {entries.map(({ status, pkg }) => (
        <Pressable
          key={pkg.name}
          onPress={() => navigation.push("ThreadExtensions", { ...threadRef, name: pkg.name })}
          layout={{
            flexDirection: "row",
            alignItems: "center",
            paddingLeft: 12,
            paddingRight: 12,
            gap: 6,
            height: 34,
            borderWidth: 1,
            maxWidth: "100%",
          }}
          style={{
            background: theme.glassFallback,
            borderColor: theme.inputBorder,
            cornerRadius: 17,
          }}
        >
          <Icon
            name={
              status.pending
                ? "exclamationmark.shield"
                : status.error
                  ? "exclamationmark.triangle"
                  : "cube"
            }
            size={15}
            color={status.error ? theme.danger : theme.primaryText}
          />
          <Text
            fontSize={13}
            fontWeight="medium"
            color={theme.foreground}
            numberOfLines={1}
            layout={{ flexShrink: 1 }}
          >
            {status.pending
              ? m(msg("Approval required"))
              : slot === "chat.composer"
                ? pkg.manifest.title
                : status.title || pkg.manifest.title}
          </Text>
          {slot === "chat.header" ? <Steps status={status} summary /> : null}
          <Icon name="chevron.right" size={11} color={theme.muted} />
        </Pressable>
      ))}
    </ChipRow>
  );
}

function ChipRow(props: { readonly header: boolean; readonly children: React.ReactNode }) {
  const insets = useSafeArea("top", "left", "right");
  return (
    <View
      layout={{
        paddingTop: props.header ? insets.top + 4 : 0,
        paddingLeft: insets.left + 12,
        paddingRight: insets.right + 12,
        flexDirection: "row",
        flexWrap: "wrap",
        gap: 6,
        paddingBottom: 4,
      }}
    >
      {props.children}
    </View>
  );
}

type ActiveProps = {
  readonly threadRef: ScopedThreadRef;
  readonly pkg: ExtensionPackage;
  readonly status: ExtensionStatus;
};

export function ExtensionControls({ threadRef, pkg, status }: ActiveProps) {
  const m = useMessages();
  const navigation = useNavigation<StackNavigationProp<DetailRoutes>>();
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const [output, setOutput] = useState<string>();
  const [logs, setLogs] = useState(false);
  const [view, setView] = useState(true);
  const [working, setWorking] = useState(false);
  const { environmentId, threadId } = threadRef;
  const pending = status.pending;
  const busy = status.busy || working;
  const run = async (
    action: string,
    args: Record<string, unknown>,
    decision?: "approve" | "reject",
  ) => {
    const target = { threadId, name: pkg.name };
    setWorking(true);
    try {
      const response = await sendExtensionCommand(
        environmentId,
        decision
          ? { ...target, op: decision, token: pending?.token }
          : { ...target, op: "action", action, args },
      );
      const result = response.result;
      if (response.pending || !mounted.current) return undefined;
      const text = !decision && extensionAgentPrompt(pkg, action, result);
      if (text) {
        const accepted = await confirmAlert({
          title: m(msg`Send this message from ${{ server: pkg.manifest.title }}?`),
          message: text,
          confirmTitle: m(msg("Send message")),
        });
        if (!accepted || !mounted.current) return { sent: false };
        const sent = await sendMessage({ environmentId, threadId, text, followUp: "queue" });
        if (sent?._tag !== "Success") throw new Error(m(msg("Extension request failed.")));
        return { sent: true };
      }
      if (
        result &&
        typeof result === "object" &&
        "terminal" in result &&
        typeof result.terminal === "string"
      ) {
        const choice = await showAlert(m(msg("Run in terminal")), result.terminal, [
          { title: m(msg("Cancel")), style: "cancel" },
          { title: m(msg("Copy")) },
          { title: m(msg("Copy and open terminal")) },
        ]);
        if (!mounted.current) return;
        if (choice === 1 || choice === 2) copyText(result.terminal);
        if (choice === 2) navigation.replace("ThreadTerminal", { environmentId, threadId });
      } else if (
        result &&
        typeof result === "object" &&
        "openUrl" in result &&
        typeof result.openUrl === "string" &&
        URL.canParse(result.openUrl)
      ) {
        const url = new URL(result.openUrl);
        if (
          url.protocol === "https:" &&
          !url.username &&
          !url.password &&
          (await confirmAction({
            title: m(msg("Open link?")),
            message: url.href,
            actionTitle: m(msg("Open")),
          })) &&
          mounted.current
        )
          openUrl(url.href);
      } else if (!status.html || !view || decision) {
        setOutput(typeof result === "string" ? result : JSON.stringify(result, null, 2));
      }
      return result;
    } finally {
      setWorking(false);
    }
  };
  const runNative = async (action: ExtensionPackage["manifest"]["actions"][number]) => {
    if (!action.requiresInput) return run(action.id, {});
    const input = await prompt({
      title: action.title,
      initialValue: "{}",
      confirmText: m(msg("Continue")),
    });
    if (input === undefined || !mounted.current) return;
    let args: unknown;
    try {
      args = JSON.parse(input);
    } catch {
      args = null;
    }
    if (!args || typeof args !== "object" || Array.isArray(args)) {
      throw new Error(m(msg("Enter a JSON object with the action arguments.")));
    }
    return run(action.id, Object.fromEntries(Object.entries(args)));
  };
  const failed = (e: unknown) => {
    if (!mounted.current) return;
    void showAlert(
      m(msg("Extension request failed.")),
      e instanceof Error ? e.message : m(msg("Try again.")),
    );
  };
  return (
    <>
      <GroupedSection>
        <TextBlock
          title={status.title || pkg.manifest.title}
          lines={[status.detail, status.error]}
          tone={status.error ? "danger" : undefined}
        />
        {status.steps?.length ? (
          <View
            layout={{
              flexDirection: extensionSteps(status.steps).chips ? "row" : "column",
              gap: extensionSteps(status.steps).chips ? 12 : 6,
              paddingLeft: 18,
              paddingTop: 12,
              paddingBottom: 12,
              flexWrap: "wrap",
            }}
          >
            <Steps status={status} />
          </View>
        ) : null}
        {status.busy ? (
          <TextBlock title={m(msg("Running…"))} lines={[status.progress.at(-1)]} />
        ) : null}
        {status.progress.length > 0 ? (
          <ActionRow
            icon="doc.text"
            title={logs ? m(msg("Hide logs")) : m(msg("Show logs"))}
            onPress={() => setLogs(!logs)}
          />
        ) : null}
        {logs ? <TextBlock lines={status.progress} /> : null}
      </GroupedSection>
      {pending ? (
        <GroupedSection title={m(msg("Approval required"))}>
          <TextBlock title={pending.action} lines={[pending.confirmation]} />
          <ActionRow
            icon="checkmark.shield"
            title={m(msg("Approve"))}
            disabled={working}
            onPress={() => void run(pending.action, {}, "approve").catch(failed)}
          />
          <ActionRow
            icon="xmark"
            title={m(msg("Reject"))}
            disabled={working}
            onPress={() => void run(pending.action, {}, "reject").catch(failed)}
          />
        </GroupedSection>
      ) : null}
      {status.html && view ? (
        <ExtensionFrame
          key={pkg.digest}
          html={status.html}
          busy={busy || !!pending}
          actions={pkg.manifest.actions}
          run={run}
        />
      ) : null}
      {output ? (
        <GroupedSection title={m(msg("Result"))}>
          <TextBlock lines={[output.slice(0, 16000)]} />
        </GroupedSection>
      ) : null}
      <GroupedSection>
        {status.html ? (
          <ActionRow
            icon="cube"
            title={view ? m(msg("Hide view")) : m(msg("Show view"))}
            onPress={() => setView(!view)}
          />
        ) : null}
        {!status.html || !view
          ? pkg.manifest.actions.map((action) => (
              <ActionRow
                key={action.id}
                icon="play"
                title={action.title}
                disabled={busy || !!pending}
                onPress={() => void runNative(action).catch(failed)}
              />
            ))
          : null}
        <ActionRow
          icon="arrow.clockwise"
          title={m(msg("Refresh"))}
          disabled={busy}
          onPress={() =>
            void sendExtensionCommand(environmentId, {
              op: "refresh",
              threadId,
              name: pkg.name,
            }).catch(failed)
          }
        />
      </GroupedSection>
    </>
  );
}

function ExtensionFrame(props: {
  readonly html: string;
  readonly busy: boolean;
  readonly actions: ExtensionPackage["manifest"]["actions"];
  readonly run: (action: string, args: Record<string, unknown>) => Promise<unknown>;
}) {
  const m = useMessages();
  const [failed, setFailed] = useState(false);
  const post = useRef<PostToPage | null>(null);
  const theme = useHtmlRenderTheme();
  const { token, source } = useMemo(() => {
    const token = randomUUID();
    return {
      token,
      source: { html: failed ? "" : extensionMobileDocument(props.html, theme, token) },
    };
  }, [props.html, theme, failed]);
  if (failed)
    return (
      <Button
        label={m(msg("Reload extension view"))}
        onPress={() => {
          setFailed(false);
        }}
      />
    );
  return (
    <WebView
      key={token}
      ephemeral
      allowedURLs={["about:blank"]}
      opensLinksExternally={false}
      source={source}
      layout={{ height: 510 }}
      nested
      onLoadError={() => setFailed(true)}
      onTerminate={() => setFailed(true)}
      onAttach={(send) => {
        post.current = send;
        return () => {
          post.current = null;
        };
      }}
      onMessage={(data) => {
        const request = parseExtensionAction(data, token);
        if (!request || !props.actions.some((action) => action.id === request.action)) return;
        const send = post.current;
        if (props.busy) {
          send?.(extensionViewResult(request.action, null, m(msg("Extension busy"))));
          return;
        }
        void props.run(request.action, request.args).then(
          (result) => {
            if (post.current === send) send?.(extensionViewResult(request.action, result));
          },
          (error: unknown) => {
            if (post.current === send)
              send?.(
                extensionViewResult(
                  request.action,
                  null,
                  error instanceof Error ? error.message : m(msg("Extension request failed.")),
                ),
              );
          },
        );
      }}
    />
  );
}
