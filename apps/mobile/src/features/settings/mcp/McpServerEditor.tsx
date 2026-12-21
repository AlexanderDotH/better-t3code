import { useAtomValue } from "@effect/atom-react";
import {
  toolsBoardRemoveServer,
  toolsBoardSaveServer,
  type ToolsBoardCard,
} from "@t3tools/client-runtime/tools-board";
import type { EnvironmentId, ServerProvider } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Alert, View } from "react-native";

import { AppText } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { uuidv4 } from "../../../lib/uuid";
import { useMobileInterfaceTranslator } from "../../../localization/useMobileInterfaceTranslator";
import { serverEnvironment } from "../../../state/server";
import {
  ManagementChoices,
  ManagementError,
  ManagementField,
  ManagementToggle,
  McpProviderRoutingFields,
} from "./ManagementFields";
import { mcpDraftFromServer, mcpServerFromDraft, type McpSecretDraft } from "./mcp-form";
import { useManagementCommand, useManagementTask } from "./useManagementCommand";

function SecretEntriesEditor(props: {
  readonly label: string;
  readonly entries: readonly McpSecretDraft[];
  readonly onChange: (entries: readonly McpSecretDraft[]) => void;
  readonly disabled: boolean;
}) {
  const translator = useMobileInterfaceTranslator();
  const patchEntry = (rowId: string, patch: Partial<McpSecretDraft>) =>
    props.onChange(
      props.entries.map((entry) => (entry.rowId === rowId ? { ...entry, ...patch } : entry)),
    );
  return (
    <View className="gap-3">
      <AppText className="font-t3-medium text-foreground">{props.label}</AppText>
      {props.entries.map((entry) => (
        <View key={entry.rowId} className="gap-3 rounded-xl border border-border-subtle p-3">
          <ManagementField
            label={translator.message("settings.mcp.editor.name")}
            value={entry.name}
            disabled={props.disabled}
            onChangeText={(name) => patchEntry(entry.rowId, { name })}
          />
          <ManagementField
            label={translator.message("settings.mcp.editor.value")}
            value={entry.value}
            placeholder={
              entry.valueRedacted
                ? translator.message("settings.mcp.editor.storedSecret")
                : undefined
            }
            secureTextEntry={entry.sensitive}
            disabled={props.disabled}
            onChangeText={(value) => patchEntry(entry.rowId, { value, valueRedacted: false })}
          />
          <ManagementToggle
            label={translator.message("settings.mcp.editor.sensitive")}
            value={entry.sensitive}
            disabled={props.disabled}
            onChange={(sensitive) => patchEntry(entry.rowId, { sensitive })}
          />
          <Button
            label={translator.message("mobile.mcp.removeEntry")}
            accessibilityLabel={translator.message("settings.mcp.editor.removeValue", {
              name: entry.name || props.label,
            })}
            tone="text"
            disabled={props.disabled}
            onPress={() =>
              props.onChange(props.entries.filter((candidate) => candidate.rowId !== entry.rowId))
            }
          />
        </View>
      ))}
      <Button
        label={translator.message("settings.mcp.editor.add")}
        icon="plus"
        disabled={props.disabled}
        onPress={() =>
          props.onChange([
            ...props.entries,
            { rowId: uuidv4(), name: "", value: "", sensitive: true, valueRedacted: false },
          ])
        }
      />
    </View>
  );
}

export function McpServerEditor(props: {
  readonly environmentId: EnvironmentId;
  readonly server: Extract<ToolsBoardCard, { kind: "server" }> | null;
  readonly existingNames: readonly string[];
  readonly providers: readonly ServerProvider[];
  readonly onSaved: () => void;
}) {
  const gt = useGT();
  const translator = useMobileInterfaceTranslator();
  const [draft, setDraft] = useState(() =>
    mcpDraftFromServer(props.server?.name ?? "", props.server?.config, props.server?.target),
  );
  const update = useManagementCommand(serverEnvironment.updateSettings);
  const signOut = useManagementCommand(serverEnvironment.mcpGatewaySignOut);
  const canSave = useAtomValue(
    serverEnvironment.adoptMcpServer.permissionAtom(props.environmentId),
  );
  const task = useManagementTask();
  const disabled = task.pending || !canSave;
  const save = (remove: boolean) =>
    void task.run(async () => {
      const patch =
        remove && props.server
          ? toolsBoardRemoveServer(props.server.name)
          : toolsBoardSaveServer(
              draft.name.trim(),
              {
                ...props.server?.config,
                ...mcpServerFromDraft(draft, props.existingNames, props.server?.name),
              },
              draft.target,
            );
      const previous = props.server?.config.transport;
      if (
        props.server &&
        previous?.type === "http" &&
        (remove || draft.transport !== "http" || draft.url.trim() !== previous.url) &&
        (await signOut({
          environmentId: props.environmentId,
          input: { server: props.server.name },
        })) === null
      )
        return;
      const result = await update({ environmentId: props.environmentId, input: { patch } });
      if (result !== null) props.onSaved();
    });
  return (
    <View className="gap-5">
      <ManagementField
        label={translator.message("settings.mcp.editor.name")}
        value={draft.name}
        disabled={disabled || props.server !== null}
        onChangeText={(name) => setDraft({ ...draft, name })}
      />
      {props.server === null ? (
        <AppText className="text-sm text-foreground-muted">
          {gt`Start with a lowercase letter. Use up to 48 lowercase letters, digits, hyphens or underscores.`}
        </AppText>
      ) : null}
      <ManagementToggle
        label={translator.message("settings.mcp.editor.enabled")}
        value={draft.enabled}
        disabled={disabled}
        onChange={(enabled) => setDraft({ ...draft, enabled })}
      />
      <McpProviderRoutingFields
        value={draft.target}
        providers={props.providers}
        disabled={disabled}
        onChange={(target) => setDraft({ ...draft, target })}
      />
      <ManagementChoices
        label={translator.message("settings.mcp.editor.transport")}
        value={draft.transport}
        choices={[
          { value: "stdio", label: "stdio" },
          { value: "http", label: "HTTP" },
        ]}
        disabled={disabled}
        onChange={(transport) => setDraft({ ...draft, transport })}
      />
      {draft.transport === "stdio" ? (
        <>
          <ManagementField
            label={translator.message("settings.mcp.editor.command")}
            value={draft.command}
            disabled={disabled}
            onChangeText={(command) => setDraft({ ...draft, command })}
          />
          <View className="gap-3">
            <AppText className="font-t3-medium text-foreground">
              {translator.message("settings.mcp.editor.arguments")}
            </AppText>
            {draft.args.map((argument, index) => (
              <View key={argument.rowId} className="gap-2">
                <ManagementField
                  label={translator.message("mobile.mcp.argument", { index: index + 1 })}
                  value={argument.value}
                  disabled={disabled}
                  onChangeText={(value) =>
                    setDraft({
                      ...draft,
                      args: draft.args.map((entry, position) =>
                        position === index ? { ...entry, value } : entry,
                      ),
                    })
                  }
                />
                <Button
                  label={translator.message("mobile.mcp.removeEntry")}
                  disabled={disabled}
                  tone="text"
                  onPress={() =>
                    setDraft({
                      ...draft,
                      args: draft.args.filter((_, position) => position !== index),
                    })
                  }
                />
              </View>
            ))}
            <Button
              label={translator.message("mobile.mcp.addArgument")}
              icon="plus"
              disabled={disabled}
              onPress={() =>
                setDraft({ ...draft, args: [...draft.args, { rowId: uuidv4(), value: "" }] })
              }
            />
          </View>
          <SecretEntriesEditor
            label={translator.message("settings.mcp.editor.environment")}
            entries={draft.env}
            disabled={disabled}
            onChange={(env) => setDraft({ ...draft, env })}
          />
        </>
      ) : (
        <>
          <ManagementField
            label={translator.message("settings.mcp.editor.url")}
            value={draft.url}
            disabled={disabled}
            onChangeText={(url) => setDraft({ ...draft, url })}
          />
          <SecretEntriesEditor
            label={translator.message("settings.mcp.editor.headers")}
            entries={draft.headers}
            disabled={disabled}
            onChange={(headers) => setDraft({ ...draft, headers })}
          />
        </>
      )}
      <ManagementError message={task.error} />
      <Button
        label={translator.message("settings.mcp.editor.save")}
        tone="primary"
        disabled={disabled}
        loading={task.pending}
        onPress={() => {
          if (props.server && draft.target !== "all" && !draft.target.length) {
            Alert.alert(
              gt`Delete this server?`,
              gt`You removed the last provider. This will delete the server from T3.`,
              [
                { text: gt`Cancel`, style: "cancel" },
                { text: gt`Delete`, style: "destructive", onPress: () => save(true) },
              ],
            );
          } else save(false);
        }}
      />
    </View>
  );
}
