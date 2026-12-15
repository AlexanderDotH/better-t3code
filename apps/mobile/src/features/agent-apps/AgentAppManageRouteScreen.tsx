import { useAtomValue } from "@effect/atom-react";
import { runAtomCommand, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  AgentAppPermission,
  type AgentAppDataInfo,
  type AgentAppFile,
  type AgentAppSummary,
  type EnvironmentId,
  type ProjectId,
} from "@t3tools/contracts";
import { agentAppPermissionText } from "@t3tools/shared/agentAppPermissionsCopy";
import {
  AGENT_APP_AGENT_CHOICE_VERSION,
  AGENT_APP_ZIP_VERSION,
  AGENT_UI_ARCHIVE_VERSION,
  AGENT_UI_RECORDS_VERSION,
  agentAppModelNames,
  agentAppUsesArchive,
  canWorkForApps,
} from "@t3tools/shared/agentUiTools";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { formatBytes } from "@t3tools/shared/formatBytes";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useState } from "react";
import { Platform, TextInput, View } from "react-native";

import {
  AndroidScreenScaffold,
  ScreenScaffoldScrollView,
} from "../../components/AndroidScreenScaffold";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { ErrorBanner } from "../../components/ui/ErrorBanner";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListSection } from "../../components/ui/ListSection";
import { ListToggleRow } from "../../components/ui/ListToggleRow";
import { Menu } from "../../components/ui/Menu";
import { SecretTextInput } from "../../components/ui/SecretTextInput";
import { NativeStackScreenOptions } from "../../native/StackHeader";
import { agentAppsEnvironment } from "../../state/agentApps";
import { useProjects, useThreadShell } from "../../state/entities";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { ModelSelectionModal, modelSelectionLabel } from "../settings/ModelSelectionModal";
import { agentAppErrorText } from "./agentApps.logic";
import { useAgentApp, type AgentAppRouteParams } from "./AgentAppRouteScreen";
import { downloadAgentAppFile, exportAgentApp, pickAndUploadAgentAppFile } from "./agentAppUpload";

type Props = StaticScreenProps<AgentAppRouteParams>;

export function AgentAppManageRouteScreen(props: Props) {
  const { environmentId, appId } = props.route.params;
  const gt = useGT();
  const navigation = useNavigation();
  const app = useAgentApp(environmentId, appId);
  const title = gt({ context: "page title, settings of one saved agent app" })`Manage app`;
  const summary = app.summary;
  const organize = useAtomCommand(agentAppsEnvironment.setPreferences);
  const writable = useAtomValue(agentAppsEnvironment.setPreferences.permissionAtom(environmentId));

  return (
    <AndroidScreenScaffold title={title}>
      <NativeStackScreenOptions options={{ title }} />
      <ScreenScaffoldScrollView
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets={Platform.OS === "ios"}
      >
        {!app.connected || !app.supported || summary === null ? (
          <Text className="py-10 text-center text-sm text-foreground-muted">
            {!app.connected
              ? gt`This environment is not connected. Connect to it to open this app.`
              : !app.supported
                ? gt`Update T3 Code on this environment to open saved apps.`
                : gt`This app was deleted.`}
          </Text>
        ) : (
          <>
            {app.loadError ? <ErrorBanner message={app.loadError} /> : null}
            <DetailsSection
              key={summary.updatedAt}
              environmentId={environmentId}
              summary={summary}
              document={app.manifest?.document ?? null}
            />
            <HostsSection hosts={summary.hosts} />
            {app.version >= AGENT_UI_ARCHIVE_VERSION &&
            (summary.permissions.length > 0 ||
              (app.manifest !== null && agentAppUsesArchive(app.manifest.document))) ? (
              <PermissionsSection
                key={`permissions:${summary.updatedAt}`}
                environmentId={environmentId}
                summary={summary}
                document={app.manifest?.document ?? null}
              />
            ) : null}
            {app.version >= 3 ? (
              <ListSection title={gt`Apps`}>
                <ListToggleRow
                  label={gt`Favorite`}
                  value={!!summary.favorite}
                  disabled={!writable}
                  onValueChange={(favorite) =>
                    void organize({ environmentId, input: { id: appId, favorite } })
                  }
                />
                <ListToggleRow
                  label={gt`Pin to sidebar`}
                  value={!!summary.pinned}
                  disabled={!writable}
                  onValueChange={(pinned) =>
                    void organize({ environmentId, input: { id: appId, pinned } })
                  }
                />
              </ListSection>
            ) : null}
            {app.version >= 3 ? (
              <AgentsSection
                key={`agents:${summary.updatedAt}`}
                environmentId={environmentId}
                summary={summary}
                document={app.manifest?.document ?? null}
              />
            ) : null}
            {app.version >= AGENT_APP_AGENT_CHOICE_VERSION &&
            (summary.agents === true || summary.permissions.includes("background")) ? (
              <AgentModelSection environmentId={environmentId} summary={summary} />
            ) : null}
            {summary.credentials.length > 0 ? (
              <ListSection title={gt`Credentials`}>
                {summary.credentials.map((credential) => (
                  <CredentialRow
                    key={credential.name}
                    environmentId={environmentId}
                    summary={summary}
                    name={credential.name}
                    label={credential.label}
                    set={
                      summary.credentialStatus.find((status) => status.name === credential.name)
                        ?.set ?? false
                    }
                  />
                ))}
              </ListSection>
            ) : null}
            {app.version >= AGENT_UI_RECORDS_VERSION ? (
              <StoredDataSection
                environmentId={environmentId}
                summary={summary}
                registry={app.registry}
              />
            ) : null}
            <FilesSection
              key={`files:${summary.updatedAt}:${summary.fileCount}`}
              version={app.version}
              environmentId={environmentId}
              summary={summary}
              registry={app.registry}
            />
            {app.version >= AGENT_APP_ZIP_VERSION ? (
              <ExportSection
                environmentId={environmentId}
                summary={summary}
                registry={app.registry}
              />
            ) : null}
            <DeleteSection
              environmentId={environmentId}
              summary={summary}
              onDeleted={() => navigation.goBack()}
            />
          </>
        )}
      </ScreenScaffoldScrollView>
    </AndroidScreenScaffold>
  );
}

const FIELD_CLASS =
  "min-h-10 rounded-lg border border-input-border bg-input px-3 py-2 text-base text-foreground";

function DetailsSection(props: {
  readonly environmentId: EnvironmentId;
  readonly summary: AgentAppSummary;
  readonly document: string | null;
}) {
  const gt = useGT();
  const m = useMessages();
  const save = useAtomCommand(agentAppsEnvironment.save, { reportFailure: false });
  const [name, setName] = useState(props.summary.name);
  const [description, setDescription] = useState(props.summary.description);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const changed = name.trim() !== props.summary.name || description !== props.summary.description;
  const { document } = props;

  const submit = async () => {
    if (document === null || name.trim() === "") return;
    setBusy(true);
    setError(null);
    const result = await save({
      environmentId: props.environmentId,
      input: {
        id: props.summary.id,
        name: name.trim(),
        description,
        document,
        hosts: [...props.summary.hosts],
        credentials: props.summary.credentials.map(({ name, label }) => ({ name, label })),
        ...(props.summary.sourceThreadId === undefined
          ? {}
          : { sourceThreadId: props.summary.sourceThreadId }),
        // Sent every time: an omitted value would keep what the saved app had.
        agents: props.summary.agents === true,
      },
    });
    setBusy(false);
    if (result._tag === "Failure") setError(agentAppErrorText(squashAtomCommandFailure(result), m));
  };

  return (
    <View className="gap-3">
      <View className="gap-1.5">
        <Text className="text-xs font-t3-medium text-foreground-secondary">{gt`Name`}</Text>
        <TextInput
          accessibilityLabel={gt`Name`}
          className={FIELD_CLASS}
          maxLength={80}
          value={name}
          onChangeText={setName}
        />
      </View>
      <View className="gap-1.5">
        <Text className="text-xs font-t3-medium text-foreground-secondary">{gt`Description`}</Text>
        <TextInput
          accessibilityLabel={gt`Description`}
          className={`${FIELD_CLASS} min-h-20`}
          multiline
          textAlignVertical="top"
          maxLength={300}
          value={description}
          onChangeText={setDescription}
        />
      </View>
      {error ? <ErrorBanner message={error} /> : null}
      <View className="self-start">
        <Button
          label={gt({ context: "verb, saves an app's name and description" })`Save`}
          size="compact"
          loading={busy}
          disabled={!changed || busy || document === null || name.trim() === ""}
          onPress={() => void submit()}
        />
      </View>
    </View>
  );
}

function HostsSection(props: { readonly hosts: ReadonlyArray<string> }) {
  const gt = useGT();
  const { monoFontFamily } = useAppearancePreferences();
  return (
    <View className="gap-1.5">
      <Text className="text-xs font-t3-medium text-foreground-secondary">{gt`Allowed hosts`}</Text>
      {props.hosts.length === 0 ? (
        <Text className="text-sm text-foreground-muted">
          {gt`It cannot send requests to any website.`}
        </Text>
      ) : (
        <>
          <Text className="text-xs text-foreground-muted">
            {gt`It may send requests, with your credentials, only to:`}
          </Text>
          <View className="flex-row flex-wrap gap-1.5">
            {props.hosts.map((host) => (
              <View key={host} className="rounded-md border border-border px-2 py-0.5">
                <Text
                  className="text-sm font-t3-medium text-foreground"
                  style={{ fontFamily: monoFontFamily }}
                >
                  {host}
                </Text>
              </View>
            ))}
          </View>
          <Text className="text-xs text-foreground-muted">
            {gt`Ask the agent to update the app to change its hosts.`}
          </Text>
        </>
      )}
    </View>
  );
}

function CredentialRow(props: {
  readonly environmentId: EnvironmentId;
  readonly summary: AgentAppSummary;
  readonly name: string;
  readonly label: string;
  readonly set: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const setCredential = useAtomCommand(agentAppsEnvironment.setCredential, {
    reportFailure: false,
  });
  const clearCredential = useAtomCommand(agentAppsEnvironment.clearCredential, {
    reportFailure: false,
  });
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const target = { environmentId: props.environmentId };

  const store = async (value: string) => {
    if (value === "" || busy) return;
    setBusy(true);
    setError(null);
    const result = await setCredential({
      ...target,
      input: { id: props.summary.id, name: props.name, value },
    });
    setBusy(false);
    if (result._tag === "Failure") {
      setError(agentAppErrorText(squashAtomCommandFailure(result), m));
      return;
    }
    setDraft("");
  };
  const clear = async () => {
    setBusy(true);
    setError(null);
    const result = await clearCredential({
      ...target,
      input: { id: props.summary.id, name: props.name },
    });
    setBusy(false);
    if (result._tag === "Failure") setError(agentAppErrorText(squashAtomCommandFailure(result), m));
  };

  return (
    <View className="gap-2 bg-grouped-card px-4 py-3">
      <View className="flex-row items-center justify-between gap-2">
        <View className="flex-1">
          <Text className="text-sm font-t3-medium text-foreground">{props.label}</Text>
          <Text className="text-xs text-foreground-muted">
            {props.set ? gt`Saved` : gt`Not set`}
          </Text>
        </View>
        {props.set ? (
          <Button
            label={gt({ context: "verb, removes a stored credential" })`Clear`}
            tone="text"
            size="compact"
            disabled={busy}
            onPress={() => void clear()}
          />
        ) : null}
      </View>
      <SecretTextInput
        accessibilityLabel={props.label}
        placeholder={props.set ? gt`Saved. Enter a new value to replace it` : props.label}
        value={draft}
        onChangeText={setDraft}
        onSubmitEditing={(value) => void store(value.trim())}
        editable={!busy}
      />
      {error ? <ErrorBanner message={error} /> : null}
      <View className="self-start">
        <Button
          label={
            props.set
              ? gt({ context: "verb, replaces a stored credential" })`Replace`
              : gt({ context: "verb, stores a credential" })`Save`
          }
          size="compact"
          loading={busy}
          disabled={busy || draft.trim() === ""}
          onPress={() => void store(draft.trim())}
        />
      </View>
    </View>
  );
}

function FilesSection(props: {
  readonly version: number;
  readonly environmentId: EnvironmentId;
  readonly summary: AgentAppSummary;
  readonly registry: ReturnType<typeof useAgentApp>["registry"];
}) {
  const gt = useGT();
  const m = useMessages();
  const { registry, environmentId } = props;
  const appId = props.summary.id;
  const [files, setFiles] = useState<ReadonlyArray<AgentAppFile> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [transfer, setTransfer] = useState<{
    readonly progress: number;
    readonly controller: AbortController;
  } | null>(null);
  const deleteFile = useAtomCommand(agentAppsEnvironment.deleteFile, { reportFailure: false });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the app's file list from the environment when the section mounts
  useEffect(() => {
    let current = true;
    void runAtomCommand(
      registry,
      agentAppsEnvironment.listFiles,
      { environmentId, input: { id: appId } },
      { reportFailure: false },
    ).then((result) => {
      if (!current) return;
      if (result._tag === "Failure") setError(agentAppErrorText(squashAtomCommandFailure(result)));
      else setFiles(result.value.files);
    });
    return () => {
      current = false;
    };
  }, [registry, environmentId, appId]);

  const upload = async () => {
    const controller = new AbortController();
    setTransfer({ progress: 0, controller });
    const name = await pickAndUploadAgentAppFile(registry, environmentId, appId, {
      signal: controller.signal,
      onProgress: (progress) => setTransfer({ progress, controller }),
    }).catch(() => null);
    setTransfer(null);
    if (name === null) return;
    const listed = await runAtomCommand(
      registry,
      agentAppsEnvironment.listFiles,
      { environmentId, input: { id: appId } },
      { reportFailure: false },
    );
    if (listed._tag === "Success") setFiles(listed.value.files);
  };
  const download = (file: AgentAppFile) =>
    void downloadAgentAppFile(registry, environmentId, appId, file, new AbortController().signal);
  const choose = (file: AgentAppFile) =>
    Dialog.alert(file.name, formatBytes(file.sizeBytes), [
      ...(props.version >= 2
        ? [
            {
              text: gt({ context: "verb, saves an app file to the device" })`Download`,
              onPress: () => download(file),
            },
          ]
        : []),
      {
        text: gt({ context: "verb, deletes a file" })`Delete`,
        style: "destructive" as const,
        onPress: () => remove(file),
      },
      { text: gt`Cancel`, style: "cancel" as const },
    ]);
  const remove = (file: AgentAppFile) =>
    Dialog.confirm({
      title: gt`Delete ${{ name: file.name }}?`,
      message: gt`The app can no longer read this file.`,
      confirmText: gt({ context: "verb, deletes a file" })`Delete`,
      destructive: true,
      onConfirm: () =>
        void deleteFile({ environmentId, input: { id: appId, name: file.name } }).then((result) => {
          if (result._tag === "Failure") {
            setError(agentAppErrorText(squashAtomCommandFailure(result), m));
          } else
            setFiles((current) => current?.filter((entry) => entry.name !== file.name) ?? null);
        }),
    });

  return (
    <ListSection title={gt`Files`}>
      {(files ?? []).map((file) => (
        <ListActionRow
          key={file.name}
          icon="doc"
          label={file.name}
          description={formatBytes(file.sizeBytes)}
          onPress={() => choose(file)}
        />
      ))}
      {files !== null && files.length === 0 ? (
        <Text className="bg-grouped-card px-4 py-3 text-sm text-foreground-muted">
          {gt`No files yet.`}
        </Text>
      ) : null}
      {error ? <ErrorBanner message={error} /> : null}
      {transfer ? (
        <ListActionRow
          icon="xmark.circle"
          label={gt`Uploading ${{ percent: Math.round(transfer.progress * 100) }}%`}
          description={gt`Tap to cancel the upload.`}
          onPress={() => transfer.controller.abort()}
        />
      ) : (
        <ListActionRow
          icon="tray.and.arrow.up"
          label={gt`Upload a file`}
          onPress={() => void upload()}
        />
      )}
    </ListSection>
  );
}

function StoredDataSection(props: {
  readonly environmentId: EnvironmentId;
  readonly summary: AgentAppSummary;
  readonly registry: ReturnType<typeof useAgentApp>["registry"];
}) {
  const gt = useGT();
  const m = useMessages();
  const { registry, environmentId } = props;
  const appId = props.summary.id;
  const clearData = useAtomCommand(agentAppsEnvironment.clearData, { reportFailure: false });
  const canClear = useAtomValue(agentAppsEnvironment.clearData.permissionAtom(environmentId));
  const [info, setInfo] = useState<AgentAppDataInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads what the app has stored from the environment when the section mounts
  useEffect(() => {
    let current = true;
    void runAtomCommand(
      registry,
      agentAppsEnvironment.dataInfo,
      { environmentId, input: { id: appId } },
      { reportFailure: false },
    ).then((result) => {
      if (!current) return;
      if (result._tag === "Failure") setError(agentAppErrorText(squashAtomCommandFailure(result)));
      else setInfo(result.value);
    });
    return () => {
      current = false;
    };
  }, [registry, environmentId, appId]);

  const clear = async () => {
    setBusy(true);
    setError(null);
    const result = await clearData({ environmentId, input: { id: appId } });
    setBusy(false);
    if (result._tag === "Failure") setError(agentAppErrorText(squashAtomCommandFailure(result), m));
    else setInfo({ collections: [], sizeBytes: 0 });
  };
  const confirm = () =>
    Dialog.confirm({
      title: gt`Clear the data of ${{ name: props.summary.name }}?`,
      message: gt`Everything this app has stored is deleted. The app, its files and its credentials stay. This cannot be undone.`,
      confirmText: gt`Clear data`,
      destructive: true,
      onConfirm: () => void clear(),
    });
  // An archive counts in the size, but is not a collection.
  const stored = info !== null && (info.collections.length > 0 || info.sizeBytes > 0);

  return (
    <ListSection title={gt`Stored data`}>
      {info?.collections.map((collection) => (
        <View
          key={collection.name}
          className="min-h-12 flex-row items-center justify-between gap-3 bg-grouped-card px-4 py-3"
        >
          <Text className="flex-1 text-base text-foreground" numberOfLines={1}>
            {collection.name}
          </Text>
          <Text className="text-sm text-foreground-muted">
            {gt`Entries: ${{ count: collection.count }}`}
          </Text>
        </View>
      ))}
      {info !== null && !stored ? (
        <Text className="bg-grouped-card px-4 py-3 text-sm text-foreground-muted">
          {gt`This app has not stored anything yet.`}
        </Text>
      ) : null}
      {error ? <ErrorBanner message={error} /> : null}
      {stored && canClear ? (
        <ListActionRow
          icon="trash"
          label={gt`Clear data`}
          description={formatBytes(info.sizeBytes)}
          tone="danger"
          loading={busy}
          onPress={confirm}
        />
      ) : null}
    </ListSection>
  );
}

/** Each permission in plain words, with a switch that gives or withdraws it. */
function PermissionsSection(props: {
  readonly environmentId: EnvironmentId;
  readonly summary: AgentAppSummary;
  readonly document: string | null;
}) {
  const gt = useGT();
  const m = useMessages();
  const { summary, document } = props;
  const save = useAtomCommand(agentAppsEnvironment.save, { reportFailure: false });
  const canSave = useAtomValue(agentAppsEnvironment.save.permissionAtom(props.environmentId));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const models = document === null ? [] : agentAppModelNames(document, summary.agentModel);
  const withdrawing = gt`Withdrawing a permission stops the work that needs it. What is already stored stays until you clear the data.`;

  const change = async (changed: AgentAppPermission, isAllowed: boolean) => {
    if (document === null) return;
    setBusy(true);
    setError(null);
    const result = await save({
      environmentId: props.environmentId,
      input: {
        id: summary.id,
        name: summary.name,
        description: summary.description,
        document,
        hosts: [...summary.hosts],
        credentials: summary.credentials.map(({ name, label }) => ({ name, label })),
        ...(summary.sourceThreadId === undefined ? {} : { sourceThreadId: summary.sourceThreadId }),
        agents: summary.agents === true,
        permissions: AgentAppPermission.literals.filter((permission) =>
          permission === changed ? isAllowed : summary.permissions.includes(permission),
        ),
      },
    });
    setBusy(false);
    if (result._tag === "Failure") setError(agentAppErrorText(squashAtomCommandFailure(result), m));
  };

  return (
    <ListSection
      title={gt`Permissions`}
      footer={
        models.length > 0
          ? `${gt`AI model: ${{ models: models.join(", ") }}`}\n${withdrawing}`
          : withdrawing
      }
    >
      {AgentAppPermission.literals.map((permission) => {
        const { title, detail } = agentAppPermissionText(permission, m);
        return (
          <ListToggleRow
            key={permission}
            label={title}
            description={detail}
            value={summary.permissions.includes(permission)}
            disabled={
              busy ||
              !canSave ||
              document === null ||
              (permission !== "archive" && !summary.permissions.includes("archive"))
            }
            onValueChange={(isAllowed) => void change(permission, isAllowed)}
          />
        );
      })}
      {error ? <ErrorBanner message={error} /> : null}
    </ListSection>
  );
}

function AgentsSection(props: {
  readonly environmentId: EnvironmentId;
  readonly summary: AgentAppSummary;
  readonly document: string | null;
}) {
  const gt = useGT();
  const m = useMessages();
  const { summary, document } = props;
  const save = useAtomCommand(agentAppsEnvironment.save, { reportFailure: false });
  const projects = useProjects().filter((project) => project.environmentId === props.environmentId);
  const sourceThread = useThreadShell(
    summary.sourceThreadId === undefined
      ? null
      : scopeThreadRef(props.environmentId, summary.sourceThreadId),
  );
  const projectId = summary.agentProjectId ?? sourceThread?.projectId ?? null;
  const project = projects.find((entry) => entry.id === projectId) ?? null;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const store = async (change: {
    readonly agents: boolean;
    readonly agentProjectId?: ProjectId | null;
  }) => {
    if (document === null) return;
    setBusy(true);
    setError(null);
    const result = await save({
      environmentId: props.environmentId,
      input: {
        id: summary.id,
        name: summary.name,
        description: summary.description,
        document,
        hosts: [...summary.hosts],
        credentials: summary.credentials.map(({ name, label }) => ({ name, label })),
        ...(summary.sourceThreadId === undefined ? {} : { sourceThreadId: summary.sourceThreadId }),
        agents: change.agents,
        ...(change.agentProjectId === undefined ? {} : { agentProjectId: change.agentProjectId }),
      },
    });
    setBusy(false);
    if (result._tag === "Failure") setError(agentAppErrorText(squashAtomCommandFailure(result), m));
  };

  return (
    <ListSection
      title={gt`Agents`}
      footer={gt`Background jobs cannot open chats or read project files.`}
    >
      <ListToggleRow
        label={gt`Allow this app to start agents`}
        value={summary.agents === true}
        disabled={busy || document === null}
        onValueChange={(agents) => void store({ agents })}
      />
      <Menu
        accessible
        accessibilityRole="button"
        accessibilityLabel={gt`Project for agents`}
        title={gt`Project for agents`}
        actions={projects.map((entry) => ({
          id: entry.id,
          title: entry.title,
          state: entry.id === projectId ? ("on" as const) : ("off" as const),
        }))}
        onPressAction={({ nativeEvent }) => {
          const chosen = projects.find((entry) => entry.id === nativeEvent.event);
          if (chosen && !busy) {
            void store({ agents: summary.agents === true, agentProjectId: chosen.id });
          }
        }}
      >
        <View className="min-h-14 flex-row items-center justify-between gap-3 bg-grouped-card px-4 py-3">
          <Text className="text-base text-foreground">{gt`Project for agents`}</Text>
          <Text className="flex-1 text-right text-sm text-foreground-muted" numberOfLines={1}>
            {project?.title ?? gt`Choose a project`}
          </Text>
        </View>
      </Menu>
      {error ? <ErrorBanner message={error} /> : null}
    </ListSection>
  );
}

/** Which model does the app's AI work. */
function AgentModelSection(props: {
  readonly environmentId: EnvironmentId;
  readonly summary: AgentAppSummary;
}) {
  const gt = useGT();
  const m = useMessages();
  const { environmentId, summary } = props;
  const config = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const setPreferences = useAtomCommand(agentAppsEnvironment.setPreferences, {
    reportFailure: false,
  });
  const canChoose = useAtomValue(agentAppsEnvironment.setPreferences.permissionAtom(environmentId));
  const sourceThread = useThreadShell(
    summary.sourceThreadId === undefined
      ? null
      : scopeThreadRef(environmentId, summary.sourceThreadId),
  );
  const [isOpen, setIsOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (config === null) return null;
  const defaultLabel = gt`The app’s default`;
  const current = summary.agentModel ?? null;
  return (
    <ListSection
      title={gt({ context: "label, the AI agent that works for an app" })`Agent`}
      footer={gt`This model does the app’s AI work, and what the app sends goes to its provider. Only Codex and Claude can search the web. Files it cannot read are set aside until you choose one that can.`}
    >
      <ListActionRow
        label={current === null ? defaultLabel : modelSelectionLabel(config, current, m)}
        disabled={!canChoose}
        onPress={() => setIsOpen(true)}
      />
      {error ? <ErrorBanner message={error} /> : null}
      <ModelSelectionModal
        config={config}
        current={current}
        allowDefault
        defaultLabel={defaultLabel}
        visible={isOpen}
        disabled={!canChoose}
        projectId={summary.agentProjectId ?? sourceThread?.projectId ?? null}
        optionPredicate={(option) =>
          canWorkForApps(
            config.providers.find((provider) => provider.instanceId === option.providerKey),
            config.environment.capabilities.agentAppsVersion ?? 0,
          )
        }
        onClose={() => setIsOpen(false)}
        onSelect={async (agentModel) => {
          const result = await setPreferences({
            environmentId,
            input: { id: summary.id, agentModel },
          });
          setError(
            result._tag === "Failure"
              ? agentAppErrorText(squashAtomCommandFailure(result), m)
              : null,
          );
        }}
      />
    </ListSection>
  );
}

function ExportSection(props: {
  readonly environmentId: EnvironmentId;
  readonly summary: AgentAppSummary;
  readonly registry: ReturnType<typeof useAgentApp>["registry"];
}) {
  const gt = useGT();
  const { environmentId, registry, summary } = props;
  const [records, setRecords] = useState(false);
  const [files, setFiles] = useState(false);
  const [busy, setBusy] = useState(false);
  const share = async () => {
    setBusy(true);
    const input = { id: summary.id, records, files };
    await exportAgentApp(registry, environmentId, input, new AbortController().signal);
    setBusy(false);
  };
  const notes = [
    records || files
      ? gt`The ZIP file is not encrypted. Anyone who has it can read what you include here.`
      : gt`Saves the app as a ZIP file. To add it on another computer, open T3 Code there and choose Import app under Apps.`,
    ...(summary.permissions.includes("archive")
      ? [
          gt`Imported chats are not part of this file. Export them inside the app on web or desktop.`,
        ]
      : []),
    ...(summary.credentials.length > 0 ? [gt`Your credentials are never exported.`] : []),
  ];
  return (
    <ListSection title={gt({ context: "section title, saving an app as a ZIP file" })`Export`}>
      <ListToggleRow
        label={gt`Include stored entries`}
        value={records}
        disabled={busy}
        onValueChange={setRecords}
      />
      {summary.fileCount > 0 ? (
        <ListToggleRow
          label={gt`Include files`}
          value={files}
          disabled={busy}
          onValueChange={setFiles}
        />
      ) : null}
      <Text className="bg-grouped-card px-4 py-3 text-sm text-foreground-muted">
        {notes.join(" ")}
      </Text>
      <ListActionRow
        icon="square.and.arrow.up"
        label={gt`Export app`}
        loading={busy}
        onPress={() => void share()}
      />
    </ListSection>
  );
}

function DeleteSection(props: {
  readonly environmentId: EnvironmentId;
  readonly summary: AgentAppSummary;
  readonly onDeleted: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const deleteApp = useAtomCommand(agentAppsEnvironment.delete, { reportFailure: false });
  const [busy, setBusy] = useState(false);
  const confirm = () =>
    Dialog.confirm({
      title: gt`Delete ${{ name: props.summary.name }}?`,
      message: gt`Its stored data, credentials and files are deleted too. This cannot be undone.`,
      confirmText: gt({ context: "verb, deletes an app" })`Delete`,
      destructive: true,
      onConfirm: () => {
        setBusy(true);
        void deleteApp({
          environmentId: props.environmentId,
          input: { id: props.summary.id },
        }).then((result) => {
          setBusy(false);
          if (result._tag === "Failure") {
            Dialog.alert(
              gt`Could not delete the app`,
              agentAppErrorText(squashAtomCommandFailure(result), m),
            );
          } else props.onDeleted();
        });
      },
    });
  return (
    <ListSection>
      <ListActionRow
        icon="trash"
        label={gt`Delete app`}
        tone="danger"
        loading={busy}
        onPress={confirm}
      />
    </ListSection>
  );
}
