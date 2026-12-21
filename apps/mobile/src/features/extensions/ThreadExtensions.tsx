import type {
  ExtensionPackage,
  ExtensionStatus,
  ExtensionsCommand,
  ScopedThreadRef,
} from "@t3tools/contracts";
import { extensionSteps } from "@t3tools/client-runtime/state/extensions";
import { useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import * as Clipboard from "expo-clipboard";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Keyboard, Pressable, View } from "react-native";
import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { SymbolView } from "../../components/ui/AppSymbol";
import { Chip } from "../../components/ui/Chip";
import { ErrorBanner } from "../../components/ui/ErrorBanner";
import { ListRow } from "../../components/ui/ListRow";
import { ListSection } from "../../components/ui/ListSection";
import { notifyClipboardWriteStart } from "../../lib/clipboardWriteObserver";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { useExtensions, type ExtensionsSession } from "../../state/extensions";
import { ThreadPanelSheet } from "../threads/ThreadPanelSheet";
import { ExtensionView } from "./ExtensionView";

const glyph = { done: "✓", pending: "○", active: "●", failed: "×", skipped: "–" };

function Summary({
  status,
  onPress,
  compact,
}: {
  status: ExtensionStatus;
  onPress: () => void;
  compact: boolean;
}) {
  const gt = useGT();
  const label = status.pending ? gt`Review action` : status.title || status.name;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[
        label,
        ...(status.steps ?? []).map((step) => step.label + " " + glyph[step.state]),
      ].join(", ")}
      onPress={onPress}
      className="min-h-11 min-w-11 android:min-h-12 android:min-w-12 max-w-28 items-center justify-center rounded-full px-2 active:opacity-70"
    >
      {compact ? (
        <SymbolView
          name="exclamationmark.shield"
          size={20}
          tintColorClassName="accent-warning-foreground"
        />
      ) : (
        <Text numberOfLines={1} className="text-xs font-t3-semibold text-primary-text">
          {label}
        </Text>
      )}
      {!compact && status.steps?.length ? (
        <View className="flex-row gap-1">
          {status.steps.slice(0, 6).map((step) => (
            <Text
              key={step.label}
              className={
                step.state === "failed"
                  ? "text-xs text-danger"
                  : step.state === "done"
                    ? "text-xs text-primary-text"
                    : "text-xs text-foreground-muted"
              }
            >
              {glyph[step.state]}
            </Text>
          ))}
        </View>
      ) : null}
    </Pressable>
  );
}

function StepSummary({ steps = [] }: { steps: ExtensionStatus["steps"] }) {
  const { chips, finished, unfinished, current } = extensionSteps(steps);
  if (!chips && !unfinished) return null;
  return (
    <Text selectable className="text-sm text-foreground-muted">
      {chips
        ? steps.map((step) => step.label + " " + glyph[step.state]).join("   ")
        : [`${finished}/${steps.length}`, current?.label].filter(Boolean).join("  ")}
    </Text>
  );
}

type Selection = { ref: ScopedThreadRef; name?: string };

export function useThreadExtensions(
  threadRef: ScopedThreadRef | null,
  openTerminal?: () => void,
  compact = false,
) {
  const gt = useGT();
  const session = useExtensions(threadRef?.environmentId ?? null, threadRef?.threadId);
  const [selection, setSelection] = useState<Selection | null>(null);
  const status =
    session.data?.statuses.find((item) => item.active && item.pending) ??
    session.data?.statuses.find(
      (item) =>
        item.active &&
        session.data?.packages.some(
          (pkg) => pkg.name === item.name && pkg.manifest.contributes.includes("chat.header"),
        ),
    );
  const open = (name?: string) => {
    Keyboard.dismiss();
    if (threadRef) setSelection({ ref: threadRef, name });
  };
  const enabled = threadRef && session.enabled;
  const matches =
    selection &&
    threadRef &&
    selection.ref.environmentId === threadRef.environmentId &&
    selection.ref.threadId === threadRef.threadId;
  if (selection && !matches) setSelection(null);
  return {
    items: enabled
      ? [
          ...(compact && status && !status.pending
            ? [
                {
                  id: "thread-extension-status",
                  title: status.title || status.name,
                  icon: "cube",
                  onPress: () => open(status.name),
                },
              ]
            : []),
          { id: "thread-extensions", title: gt`Extensions`, icon: "cube", onPress: () => open() },
        ]
      : [],
    accessory:
      enabled && status && (!compact || status.pending) ? (
        <Summary compact={compact} status={status} onPress={() => open(status.name)} />
      ) : null,
    sheet:
      enabled && matches ? (
        <ExtensionSheet
          key={JSON.stringify(threadRef)}
          session={session}
          initialName={selection.name}
          onClose={() => setSelection(null)}
          openTerminal={openTerminal}
        />
      ) : null,
  };
}

export function ExtensionComposer({ threadRef }: { threadRef: ScopedThreadRef }) {
  const session = useExtensions(threadRef.environmentId, threadRef.threadId);
  const [name, setName] = useState<string | null>(null);
  const packages = session.data?.packages.filter(
    (pkg) =>
      pkg.manifest.contributes.includes("chat.composer") &&
      session.data?.statuses.some((status) => status.name === pkg.name && status.active),
  );
  if (!packages?.length) return null;
  return (
    <View className="flex-row flex-wrap gap-2 px-2 py-1">
      {packages.map((pkg) => (
        <Chip
          key={pkg.name}
          icon="cube"
          label={pkg.manifest.title}
          onPress={() => {
            Keyboard.dismiss();
            setName(pkg.name);
          }}
        />
      ))}
      {name ? (
        <ExtensionSheet session={session} initialName={name} onClose={() => setName(null)} />
      ) : null}
    </View>
  );
}

export function ExtensionDetails({ threadRef }: { threadRef: ScopedThreadRef }) {
  const session = useExtensions(threadRef.environmentId, threadRef.threadId);
  const statuses = session.data?.statuses.filter(
    (item) =>
      item.active &&
      session.data?.packages.some(
        (pkg) => pkg.name === item.name && pkg.manifest.contributes.includes("chat.details"),
      ),
  );
  return (
    statuses?.map((status) => (
      <View key={status.name} className="gap-1">
        <Text className="font-t3-medium">{status.title ?? status.name}</Text>
        <StepSummary steps={status.steps} />
        {status.detail ? (
          <Text selectable className="text-sm text-foreground-muted">
            {status.detail}
          </Text>
        ) : null}
      </View>
    )) ?? null
  );
}

function ExtensionSheet({
  session,
  onClose,
  initialName,
  openTerminal,
}: {
  session: ExtensionsSession;
  onClose: () => void;
  initialName?: string;
  openTerminal?: () => void;
}) {
  const gt = useGT();
  const navigation =
    useNavigation<NativeStackNavigationProp<{ SettingsExtensions: { environmentId?: string } }>>();
  const [name, setName] = useState(initialName);
  const pkg = session.data?.packages.find((item) => item.name === name);
  const status = session.data?.statuses.find((item) => item.name === name);
  return (
    <ThreadPanelSheet title={pkg?.manifest.title ?? gt`Extensions`} onClose={onClose}>
      {session.error ? (
        <>
          <ErrorBanner message={session.error} />
          <Button label={gt`Retry`} onPress={session.refresh} />
        </>
      ) : null}
      {pkg ? (
        <>
          <Button
            size="compact"
            tone="text"
            label={gt`All extensions`}
            icon="chevron.left"
            onPress={() => setName(undefined)}
          />
          <ExtensionPanel
            key={pkg.digest}
            session={session}
            pkg={pkg}
            status={status}
            openTerminal={
              openTerminal
                ? () => {
                    onClose();
                    openTerminal();
                  }
                : undefined
            }
          />
        </>
      ) : (
        <>
          {session.data?.packages.length ? (
            <ListSection title={session.label ?? undefined}>
              {session.data.packages.map((item) => {
                const state = session.data?.statuses.find((entry) => entry.name === item.name);
                return (
                  <ListRow
                    key={item.name}
                    icon="cube"
                    label={item.manifest.title}
                    description={state?.title || item.description}
                    detail={
                      state?.pending ? gt`Review action` : state?.active ? gt`Active` : gt`Inactive`
                    }
                    onPress={() => setName(item.name)}
                  />
                );
              })}
            </ListSection>
          ) : session.isPending && !session.data ? (
            <Text>{gt`Loading…`}</Text>
          ) : (
            <Text>{gt`No installed extensions`}</Text>
          )}
          <Button
            label={gt`Manage extensions`}
            icon="cube"
            onPress={() => {
              onClose();
              navigation.navigate("SettingsExtensions", {
                environmentId: session.environmentId ?? undefined,
              });
            }}
          />
        </>
      )}
    </ThreadPanelSheet>
  );
}

function ExtensionPanel({
  session,
  pkg,
  status,
  openTerminal,
}: {
  session: ExtensionsSession;
  pkg: ExtensionPackage;
  status?: ExtensionStatus;
  openTerminal?: () => void;
}) {
  const gt = useGT();
  const [error, setError] = useState<string | null>(null);
  const [output, setOutput] = useState<unknown>(null);
  const [logs, setLogs] = useState(false);
  const [working, setWorking] = useState(false);
  const [input, setInput] = useState<{ action: string; json: string } | null>(null);
  const { name, digest, manifest } = pkg;
  const { project } = session;
  const target = project ? { projectId: project.id } : {};
  const send = async (input: ExtensionsCommand) => {
    setError(null);
    const response = await session.run({ ...input, name, digest });
    if (response.pending) return { pending: true };
    return response.result;
  };
  const report = (reason: unknown) =>
    setError(reason instanceof Error ? reason.message : String(reason));
  const perform = (command: ExtensionsCommand) => {
    if (working) return;
    setWorking(true);
    setOutput(null);
    void send(command)
      .then((value) => setOutput(value), report)
      .finally(() => setWorking(false));
  };
  const runWithArgs = () => {
    if (!input) return;
    let value: unknown;
    try {
      value = JSON.parse(input.json);
    } catch {
      value = null;
    }
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      setError(gt`Enter a JSON object with the action arguments.`);
      return;
    }
    perform({
      op: "action",
      action: input.action,
      args: Object.fromEntries(Object.entries(value)),
    });
    setInput(null);
  };
  const pending = status?.pending;
  const busy = working || status?.busy === true;
  const handoff = typeof output === "object" && output ? output : null;
  const terminal =
    handoff && "terminal" in handoff && typeof handoff.terminal === "string"
      ? handoff.terminal
      : null;
  const url =
    handoff &&
    "openUrl" in handoff &&
    typeof handoff.openUrl === "string" &&
    /^https:\/\//i.test(handoff.openUrl)
      ? handoff.openUrl
      : null;
  return (
    <>
      {status?.error || error ? <ErrorBanner message={error ?? status?.error ?? ""} /> : null}
      {!status?.active ? (
        <>
          <Text>{pkg.description}</Text>
          <Text selectable className="text-sm text-foreground-muted">
            {[name, pkg.version, pkg.publisher, pkg.source, pkg.digest].filter(Boolean).join("\n")}
          </Text>
          <Text className="font-t3-semibold">{gt`Requested access`}</Text>
          {manifest.permissions.map((permission) => (
            <Text key={permission}>{permission}</Text>
          ))}
          <Text>{gt`This package can run programs, read files and change data with the full access of the server user on ${{ host: session.label ?? "" }}. Only activate packages you trust.`}</Text>
          {project ? (
            <Text>{gt`This enables the extension in all current and future chats in “${{ project: project.name }}”, including scheduled ones.`}</Text>
          ) : null}
          <Button
            tone="primary"
            fullWidth
            disabled={busy}
            label={
              project
                ? status?.trusted
                  ? gt`Activate in this project`
                  : gt`Trust and activate in this project`
                : status?.trusted
                  ? gt`Activate in this chat`
                  : gt`Trust this version and activate`
            }
            onPress={() => perform({ op: "activate", ...target })}
          />
        </>
      ) : (
        <>
          {pending ? (
            <View className="gap-3 rounded-2xl bg-grouped-card p-4">
              <Text className="font-t3-semibold">{gt`Review action`}</Text>
              <Text selectable>{pending.confirmation}</Text>
              <View className="flex-row flex-wrap gap-2">
                <Button
                  tone="primary"
                  label={gt`Approve`}
                  disabled={working}
                  onPress={() => perform({ op: "approve", token: pending.token })}
                />
                <Button
                  label={gt`Reject`}
                  disabled={working}
                  onPress={() => perform({ op: "reject", token: pending.token })}
                />
              </View>
            </View>
          ) : null}
          {status.title ? <Text className="font-t3-semibold">{status.title}</Text> : null}
          {extensionSteps(status.steps).chips ? (
            <View className="flex-row flex-wrap gap-2">
              {status.steps?.map((step) => (
                <Chip
                  key={step.label}
                  label={step.label + " " + glyph[step.state]}
                  selected={step.state === "done"}
                />
              ))}
            </View>
          ) : status.html && manifest.contributes.includes("views") ? (
            <StepSummary steps={status.steps} />
          ) : (
            status.steps?.map((step) => (
              <Text
                key={step.label}
                className={
                  step.state === "failed" ? "text-sm text-danger" : "text-sm text-foreground-muted"
                }
              >
                {glyph[step.state] + "  " + step.label}
              </Text>
            ))
          )}
          {status.detail ? (
            <Text selectable className="text-sm text-foreground-muted">
              {status.detail}
            </Text>
          ) : null}
          {busy ? <Text>{gt`Running…`}</Text> : null}
          {status.progress.length ? (
            <>
              <Button
                size="compact"
                label={logs ? gt`Hide log` : gt`Show log`}
                onPress={() => setLogs(!logs)}
              />
              <Text selectable className="font-mono text-xs">
                {logs ? status.progress.join("\n") : status.progress.at(-1)}
              </Text>
            </>
          ) : null}
          {terminal ? (
            <>
              <Text selectable className="font-mono">
                {terminal}
              </Text>
              <Button
                label={openTerminal ? gt`Copy and open terminal` : gt`Copy command`}
                onPress={() => {
                  notifyClipboardWriteStart();
                  void Clipboard.setStringAsync(terminal).then(() => openTerminal?.(), report);
                }}
              />
            </>
          ) : null}
          {url ? (
            <View className="gap-1">
              <Text selectable className="text-sm text-foreground-muted">
                {url}
              </Text>
              <Button label={gt`Open link`} onPress={() => void tryOpenExternalUrl(url)} />
            </View>
          ) : null}
          {output != null && !terminal && !url ? (
            <Text selectable className="text-sm">
              {typeof output === "string" ? output : JSON.stringify(output, null, 2)}
            </Text>
          ) : null}
          {status.html && manifest.contributes.includes("views") ? (
            <ExtensionView
              key={status.html}
              html={status.html}
              pkg={pkg}
              thread={
                session.environmentId && session.threadId
                  ? { environmentId: session.environmentId, threadId: session.threadId }
                  : null
              }
              onAction={async (action, args) => {
                const result = await send({ op: "action", action, args });
                if (
                  result &&
                  typeof result === "object" &&
                  ("terminal" in result || "openUrl" in result)
                )
                  setOutput(result);
                return result;
              }}
            />
          ) : null}
          {manifest.actions.length &&
          (!status.html || manifest.contributes.includes("commands")) ? (
            <ListSection title={gt`Commands`}>
              {manifest.actions
                .filter((action) => !action.requiresInput || !status.html)
                .map((action) => (
                  <ListRow
                    key={action.id}
                    label={action.title}
                    detail={action.shortcut}
                    disabled={busy || !!pending}
                    onPress={() =>
                      action.requiresInput
                        ? setInput({ action: action.id, json: "{}" })
                        : perform({ op: "action", action: action.id })
                    }
                  />
                ))}
            </ListSection>
          ) : null}
          {input ? (
            <View className="gap-2">
              <Text className="text-sm">
                {manifest.actions.find((item) => item.id === input.action)?.description ??
                  input.action}
              </Text>
              <AppTextInput
                autoCapitalize="none"
                autoCorrect={false}
                multiline
                accessibilityLabel={gt`Enter a JSON object with the action arguments.`}
                value={input.json}
                onChangeText={(json) => setInput({ ...input, json })}
                className="rounded-xl border border-input-border bg-input p-3 font-mono"
              />
              <View className="flex-row gap-2">
                <Button disabled={busy || !!pending} label={gt`Run`} onPress={runWithArgs} />
                <Button label={gt`Cancel`} onPress={() => setInput(null)} />
              </View>
            </View>
          ) : null}
          <View className="flex-row flex-wrap gap-2">
            <Button
              label={gt`Refresh`}
              icon="arrow.clockwise"
              disabled={busy}
              onPress={() => perform({ op: "refresh" })}
            />
            <Button
              tone="text"
              label={project ? gt`Deactivate in this project` : gt`Deactivate`}
              disabled={working}
              onPress={() => perform({ op: "deactivate", ...target })}
            />
          </View>
        </>
      )}
    </>
  );
}
