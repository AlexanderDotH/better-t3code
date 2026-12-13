import type {
  ExtensionsCommand,
  ExtensionsResult,
  GitExtensionSource,
  GitExtensionSourceInput,
} from "@t3tools/contracts";
import { msg } from "gt-i18n";
import { useState } from "react";

import { useMessages } from "../../i18n/messages.ts";
import { GroupedSection } from "../../ui/Grouped.tsx";
import { confirmAction, showAlert } from "../../ui/uikit.ts";
import { ActionRow, FieldRow, TextBlock, ToggleRow } from "../settings/controls.tsx";

export type Run = (
  command: ExtensionsCommand,
  done?: (result: ExtensionsResult) => void,
) => Promise<void>;
type Controls = { readonly run: Run; readonly working: boolean };

function sourceInput(source: GitExtensionSourceInput): GitExtensionSourceInput {
  return {
    ...(source.id ? { id: source.id } : {}),
    label: source.label.trim(),
    url: source.url.trim(),
    ...(source.branch?.trim() ? { branch: source.branch.trim() } : {}),
    ...(source.directory?.trim() ? { directory: source.directory.trim() } : {}),
    autoSync: source.autoSync,
    paused: source.paused,
  };
}

function SourceEditor({
  source,
  run,
  working,
  close,
}: Controls & {
  readonly source?: GitExtensionSource;
  readonly close: () => void;
}) {
  const m = useMessages();
  const [label, setLabel] = useState(source?.label ?? "");
  const [url, setUrl] = useState(source?.url ?? "");
  const [branch, setBranch] = useState(source?.branch ?? "");
  const [directory, setDirectory] = useState(source?.directory ?? "");
  const [autoSync, setAutoSync] = useState(source?.autoSync ?? true);
  const gitSource = sourceInput({
    label,
    url,
    branch,
    directory,
    autoSync,
    id: source?.id,
    paused: source?.paused ?? false,
  });
  const valid = !!gitSource.label && !!gitSource.url;
  return (
    <GroupedSection
      title={source ? m(msg("Edit Git repository")) : m(msg("Add Git repository"))}
      footer={m(
        msg(
          "Use the SSH agent or HTTPS credential helper on the chosen environment. Keep passwords and tokens out of the URL.",
        ),
      )}
    >
      <FieldRow defaultValue={label} onChange={setLabel} placeholder={m(msg("Display name"))} />
      <FieldRow defaultValue={url} onChange={setUrl} placeholder={m(msg("Git URL"))} />
      <FieldRow
        defaultValue={branch}
        onChange={setBranch}
        placeholder={m(msg("Branch (optional)"))}
      />
      <FieldRow
        defaultValue={directory}
        onChange={setDirectory}
        placeholder={m(msg("Subdirectory (optional)"))}
      />
      <ToggleRow title={m(msg("Sync hourly"))} value={autoSync} onChange={setAutoSync} />
      <ActionRow
        icon="network"
        title={m(msg("Test connection"))}
        disabled={!valid || working}
        onPress={() =>
          void run(
            { op: "gitTest", gitSource },
            (reply) =>
              void showAlert(
                m(msg("Connection successful")),
                typeof reply.result === "string" ? reply.result : gitSource.label,
              ),
          )
        }
      />
      <ActionRow
        icon="checkmark"
        title={m(msg("Save"))}
        disabled={!valid || working}
        onPress={() => void run({ op: "gitSave", gitSource }, close)}
      />
      <ActionRow icon="xmark" title={m(msg("Cancel"))} disabled={working} onPress={close} />
    </GroupedSection>
  );
}

export function GitSources({
  sources,
  run,
  working,
}: Controls & { readonly sources: readonly GitExtensionSource[] }) {
  const m = useMessages();
  const [editing, setEditing] = useState<string>();
  if (editing !== undefined) {
    const source = sources.find((item) => item.id === editing);
    if (source || editing === "")
      return (
        <SourceEditor
          key={editing}
          source={source}
          run={run}
          working={working}
          close={() => setEditing(undefined)}
        />
      );
  }
  return (
    <>
      <GroupedSection title={m(msg("Git repositories"))}>
        <ActionRow
          icon="plus"
          title={m(msg("Add Git repository"))}
          disabled={working}
          onPress={() => setEditing("")}
        />
      </GroupedSection>
      {sources.map((source) => {
        const busy = working || source.syncing;
        const status = source.paused
          ? m(msg("Paused"))
          : source.syncing
            ? m(msg("Syncing…"))
            : source.error
              ? m(msg("Sync failed"))
              : source.commit
                ? m(msg("Connected"))
                : m(msg("Not synced"));
        return (
          <GroupedSection key={source.id}>
            <TextBlock
              title={source.label}
              lines={[
                source.url,
                [source.branch || m(msg("Default branch")), source.directory]
                  .filter(Boolean)
                  .join(" · "),
                [
                  status,
                  source.autoSync ? m(msg("Sync hourly")) : m(msg("Manual")),
                  m(msg("Extensions")) + " · " + source.count,
                ].join(" · "),
                source.lastSync
                  ? m(msg("Last sync")) + " · " + new Date(source.lastSync).toLocaleString()
                  : undefined,
                source.commit,
              ]}
            />
            {source.error || source.warnings.length ? (
              <TextBlock tone="danger" lines={[source.error, ...source.warnings]} />
            ) : null}
            <ActionRow
              icon="arrow.clockwise"
              title={m(msg("Sync now"))}
              busy={source.syncing}
              busyTitle={m(msg("Syncing…"))}
              disabled={busy || source.paused}
              onPress={() => void run({ op: "gitSync", gitId: source.id })}
            />
            <ActionRow
              icon={source.paused ? "play" : "pause"}
              title={source.paused ? m(msg("Resume")) : m(msg("Pause"))}
              disabled={busy}
              onPress={() =>
                void run({
                  op: "gitSave",
                  gitSource: sourceInput({ ...source, paused: !source.paused }),
                })
              }
            />
            <ActionRow
              icon="pencil"
              title={m(msg("Edit Git repository"))}
              disabled={busy}
              onPress={() => setEditing(source.id)}
            />
            <ActionRow
              icon="trash"
              title={m(msg("Remove"))}
              disabled={busy}
              onPress={async () => {
                if (
                  await confirmAction({
                    title: m(msg("Remove catalog?")),
                    message: [
                      source.label,
                      source.url,
                      m(msg("Removing this source keeps installed extensions.")),
                    ].join("\n"),
                    actionTitle: m(msg("Remove")),
                    destructive: true,
                  })
                )
                  await run({ op: "gitRemove", gitId: source.id });
              }}
            />
          </GroupedSection>
        );
      })}
    </>
  );
}
