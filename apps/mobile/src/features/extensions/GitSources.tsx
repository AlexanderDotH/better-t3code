import type { ExtensionsCommand, GitExtensionSourceInput } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { ErrorBanner } from "../../components/ui/ErrorBanner";
import { ListRow } from "../../components/ui/ListRow";
import { ListSection } from "../../components/ui/ListSection";
import { ListToggleRow } from "../../components/ui/ListToggleRow";
import type { ExtensionsSession } from "../../state/extensions";
import { ThreadPanelSheet } from "../threads/ThreadPanelSheet";

function sourceFields(source: GitExtensionSourceInput): GitExtensionSourceInput {
  const branch = source.branch?.trim();
  const directory = source.directory?.trim();
  return {
    ...(source.id ? { id: source.id } : {}),
    label: source.label.trim(),
    url: source.url.trim(),
    ...(branch ? { branch } : {}),
    ...(directory ? { directory } : {}),
    autoSync: source.autoSync,
    paused: source.paused,
  };
}

export function GitSources({
  session,
  busy,
  run,
}: {
  session: ExtensionsSession;
  busy: boolean;
  run: (input: ExtensionsCommand) => Promise<void>;
}) {
  const gt = useGT();
  const [editing, setEditing] = useState<GitExtensionSourceInput | null>(null);
  return (
    <>
      <ListSection title={gt`Git repositories`}>
        <ListRow
          icon="plus"
          label={gt`Add Git repository`}
          disabled={busy}
          onPress={() => setEditing({ label: "", url: "", autoSync: true, paused: false })}
        />
      </ListSection>
      {session.data?.gitSources?.map((source) => {
        const disabled = busy || source.syncing;
        return (
          <ListSection key={source.id}>
            <ListRow
              icon="arrow.triangle.branch"
              label={source.label}
              description={source.url}
              detail={
                source.syncing
                  ? gt`Syncing…`
                  : source.paused
                    ? gt`Paused`
                    : source.error
                      ? gt`Error`
                      : source.lastSync
                        ? gt`Connected`
                        : gt`Not synced`
              }
              disabled={disabled}
              onPress={() => setEditing(sourceFields(source))}
            />
            <View className="gap-2 px-4 pb-4">
              <Text className="text-sm text-foreground-muted">
                {[
                  source.branch || gt`Default branch`,
                  source.directory,
                  gt`Packages: ${{ count: source.count }}`,
                  source.autoSync ? gt`Sync hourly` : gt`Manual`,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </Text>
              {source.lastSync ? (
                <Text className="text-sm text-foreground-muted">
                  {gt`Last sync`} · {new Date(source.lastSync).toLocaleString()}
                </Text>
              ) : null}
              {source.commit ? (
                <Text selectable className="font-mono text-xs text-foreground-muted">
                  {source.commit}
                </Text>
              ) : null}
              {source.error ? <ErrorBanner message={source.error} /> : null}
              {source.warnings.length ? <ErrorBanner message={source.warnings.join("\n")} /> : null}
              <View className="flex-row flex-wrap gap-2">
                <Button
                  size="compact"
                  icon="arrow.clockwise"
                  label={gt`Sync now`}
                  disabled={disabled}
                  onPress={() => void run({ op: "gitSync", gitId: source.id })}
                />
                <Button
                  size="compact"
                  label={source.paused ? gt`Resume` : gt`Pause`}
                  disabled={disabled}
                  onPress={() =>
                    void run({
                      op: "gitSave",
                      gitSource: { ...sourceFields(source), paused: !source.paused },
                    })
                  }
                />
                <Button
                  size="compact"
                  label={gt`Edit`}
                  disabled={disabled}
                  onPress={() => setEditing(sourceFields(source))}
                />
                <Button
                  size="compact"
                  tone="danger"
                  label={gt`Remove`}
                  disabled={disabled}
                  onPress={() =>
                    Dialog.confirm({
                      title: gt`Remove ${{ name: source.label }}?`,
                      message: gt`Removing this source keeps installed extensions.`,
                      confirmText: gt`Remove`,
                      destructive: true,
                      onConfirm: () => void run({ op: "gitRemove", gitId: source.id }),
                    })
                  }
                />
              </View>
            </View>
          </ListSection>
        );
      })}
      {editing ? (
        <SourceEditor initial={editing} session={session} close={() => setEditing(null)} />
      ) : null}
    </>
  );
}

function SourceEditor({
  initial,
  session,
  close,
}: {
  initial: GitExtensionSourceInput;
  session: ExtensionsSession;
  close: () => void;
}) {
  const gt = useGT();
  const [draft, setDraft] = useState(initial);
  const [pending, setPending] = useState<"gitTest" | "gitSave" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [commit, setCommit] = useState<string | null>(null);
  const update = (patch: Partial<GitExtensionSourceInput>) => {
    setDraft({ ...draft, ...patch });
    setError(null);
    setCommit(null);
  };
  const fields = [
    ["label", gt`Display name`],
    ["url", gt`Git URL`],
    ["branch", gt`Branch (optional)`],
    ["directory", gt`Subdirectory (optional)`],
  ] as const;
  const source = sourceFields(draft);
  const submit = async (op: "gitTest" | "gitSave") => {
    if (pending) return;
    setPending(op);
    setError(null);
    setCommit(null);
    await session.run({ op, gitSource: source }).then(
      (reply) => {
        if (op === "gitSave") close();
        else setCommit(typeof reply.result === "string" ? reply.result : "");
      },
      (cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause)),
    );
    setPending(null);
  };
  const disabled = pending !== null || !source.label || !source.url;
  return (
    <ThreadPanelSheet
      title={initial.id ? gt`Edit Git repository` : gt`Add Git repository`}
      onClose={() => {
        if (!pending) close();
      }}
    >
      <Text className="text-sm text-foreground-muted">{gt`Use the SSH agent or HTTPS credential helper on the chosen environment. Keep passwords and tokens out of the URL.`}</Text>
      {fields.map(([name, label]) => (
        <View key={name} className="gap-1">
          <Text className="text-sm font-t3-medium">{label}</Text>
          <AppTextInput
            autoCapitalize="none"
            autoCorrect={false}
            accessibilityLabel={label}
            editable={!pending}
            className="rounded-xl border border-input-border bg-input p-3"
            value={draft[name] ?? ""}
            placeholder={
              name === "url"
                ? "git@github.com:team/extensions.git"
                : name === "branch"
                  ? gt`Default branch`
                  : undefined
            }
            maxLength={name === "url" ? 2048 : 512}
            onChangeText={(value) => update({ [name]: value })}
          />
        </View>
      ))}
      <ListToggleRow
        label={gt`Sync hourly`}
        value={draft.autoSync}
        disabled={pending !== null}
        onValueChange={(autoSync) => update({ autoSync })}
      />
      {error ? <ErrorBanner message={error} /> : null}
      {commit !== null ? (
        <Text selectable className="text-sm text-primary-text">
          {gt`Connection successful`}
          {"\n"}
          {commit}
        </Text>
      ) : null}
      <View className="flex-row flex-wrap gap-2">
        <Button
          label={gt`Test connection`}
          loading={pending === "gitTest"}
          disabled={disabled}
          onPress={() => void submit("gitTest")}
        />
        <Button
          label={gt`Save`}
          tone="primary"
          loading={pending === "gitSave"}
          disabled={disabled}
          onPress={() => void submit("gitSave")}
        />
      </View>
    </ThreadPanelSheet>
  );
}
