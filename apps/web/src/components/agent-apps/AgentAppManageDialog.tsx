import { useAtomValue } from "@effect/atom-react";
import { runAtomCommand, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  AgentAppPermission,
  ProjectId,
  type AgentAppDataInfo,
  type AgentAppFile,
  type AgentAppManifest,
  type AgentAppSummary,
  type EnvironmentId,
} from "@t3tools/contracts";
import { agentAppPermissionText } from "@t3tools/shared/agentAppPermissionsCopy";
import {
  AGENT_APP_ZIP_VERSION,
  AGENT_UI_ARCHIVE_VERSION,
  AGENT_UI_RECORDS_VERSION,
  agentAppModelNames,
  agentAppUsesArchive,
} from "@t3tools/shared/agentUiTools";
import { T, useGT, useMessages, Var } from "gt-react";
import { DownloadIcon, GlobeIcon, Trash2Icon, UploadIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { formatBytes } from "../../lib/formatBytes";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { useProjects, useThreadShell } from "../../state/entities";
import { agentAppsEnvironment } from "../../state/agentApps";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogClose,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { NativeSelect } from "../ui/select";
import { Switch } from "../ui/switch";
import { toastManager } from "../ui/toast";
import { AgentAppAgentField } from "./AgentAppAgentPicker";
import { AgentAppExportDialog } from "./AgentAppExportDialog";
import { agentAppErrorText } from "./agentApps.logic";
import { agentAppsVersion, downloadAgentAppFile, uploadAgentAppFile } from "./agentAppUpload";

type DeleteTarget = Pick<AgentAppSummary, "id" | "name" | "credentialStatus" | "fileCount">;

/** Confirms deleting an app, naming the data, credentials and files that go with it. */
export function AgentAppDeleteDialog({
  environmentId,
  app,
  open,
  onOpenChange,
  onDeleted,
}: {
  readonly environmentId: EnvironmentId;
  readonly app: DeleteTarget;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onDeleted?: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const remove = useAtomCommand(agentAppsEnvironment.delete, { reportFailure: false });
  const canDelete = useAtomValue(agentAppsEnvironment.delete.permissionAtom(environmentId));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const setCredentials = app.credentialStatus.filter((status) => status.set).length;

  const confirm = async () => {
    setBusy(true);
    setError(null);
    const result = await remove({ environmentId, input: { id: app.id } });
    setBusy(false);
    if (result._tag === "Failure") {
      setError(agentAppErrorText(squashAtomCommandFailure(result), m));
      return;
    }
    toastManager.add({ type: "success", title: gt`Deleted ${{ name: app.name }}` });
    onOpenChange(false);
    onDeleted?.();
  };

  return (
    <AlertDialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <AlertDialogPopup>
        <AlertDialogHeader>
          <AlertDialogTitle>
            <T>
              Delete “<Var>{app.name}</Var>”?
            </T>
          </AlertDialogTitle>
          <AlertDialogDescription>
            <T>
              Its stored data, credentials (<Var>{setCredentials}</Var>) and uploaded files (
              <Var>{app.fileCount}</Var>) are deleted with it. This cannot be undone.
            </T>
          </AlertDialogDescription>
          {error ? (
            <p aria-live="polite" className="text-destructive-foreground text-sm">
              {error}
            </p>
          ) : null}
          {canDelete ? null : (
            <p className="text-muted-foreground text-sm">
              <T>Your session on this environment cannot delete apps.</T>
            </p>
          )}
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogClose render={<Button variant="outline" disabled={busy} />}>
            <T>Cancel</T>
          </AlertDialogClose>
          <Button
            variant="destructive"
            disabled={busy || !canDelete}
            onClick={() => void confirm()}
          >
            {busy ? gt`Deleting…` : gt`Delete app`}
          </Button>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}

function CredentialRow({
  environmentId,
  app,
  name,
  label,
  isSet,
  canWrite,
}: {
  readonly environmentId: EnvironmentId;
  readonly app: AgentAppSummary;
  readonly name: string;
  readonly label: string;
  readonly isSet: boolean;
  readonly canWrite: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const setCredential = useAtomCommand(agentAppsEnvironment.setCredential, {
    reportFailure: false,
  });
  const clearCredential = useAtomCommand(agentAppsEnvironment.clearCredential, {
    reportFailure: false,
  });
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputId = `agent-app-credential-${name}`;

  const store = async () => {
    if (value === "") return;
    setBusy(true);
    setError(null);
    const result = await setCredential({ environmentId, input: { id: app.id, name, value } });
    setBusy(false);
    if (result._tag === "Failure") {
      setError(agentAppErrorText(squashAtomCommandFailure(result), m));
      return;
    }
    setValue("");
    toastManager.add({ type: "success", title: gt`Saved ${{ credential: label }}` });
  };

  const clear = async () => {
    setBusy(true);
    setError(null);
    const result = await clearCredential({ environmentId, input: { id: app.id, name } });
    setBusy(false);
    if (result._tag === "Failure") {
      setError(agentAppErrorText(squashAtomCommandFailure(result), m));
      return;
    }
    toastManager.add({ type: "success", title: gt`Cleared ${{ credential: label }}` });
  };

  return (
    <li className="flex flex-col gap-1.5">
      <div className="flex items-center gap-2">
        <div className="flex min-w-0 flex-1 items-baseline gap-2">
          <Label htmlFor={inputId}>{label}</Label>
          <span className="truncate font-mono text-muted-foreground text-xs">{name}</span>
        </div>
        <Badge variant={isSet ? "success" : "warning"}>
          {isSet ? gt({ context: "credential state" })`Set` : gt`Missing`}
        </Badge>
      </div>
      <form
        className="flex items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void store();
        }}
      >
        <Input
          id={inputId}
          type="password"
          autoComplete="off"
          value={value}
          onChange={(event) => setValue(event.target.value)}
          placeholder={isSet ? gt`Enter a new value to replace it` : gt`Paste the value`}
          disabled={busy || !canWrite}
          className="flex-1"
        />
        <Button type="submit" size="sm" disabled={busy || !canWrite || value === ""}>
          {isSet ? gt`Replace` : gt({ context: "verb, stores a credential" })`Set`}
        </Button>
        {isSet ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy || !canWrite}
            onClick={() => void clear()}
          >
            <T context="verb, removes a stored credential">Clear</T>
          </Button>
        ) : null}
      </form>
      {error ? (
        <p aria-live="polite" className="text-destructive-foreground text-xs">
          {error}
        </p>
      ) : null}
    </li>
  );
}

function FilesSection({
  environmentId,
  app,
  canWrite,
}: {
  readonly environmentId: EnvironmentId;
  readonly app: AgentAppSummary;
  readonly canWrite: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const appId = app.id;
  const fileCount = app.fileCount;
  const deleteFile = useAtomCommand(agentAppsEnvironment.deleteFile, { reportFailure: false });
  const [files, setFiles] = useState<ReadonlyArray<AgentAppFile> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const downloadable = agentAppsVersion(environmentId) >= 2;

  const [listGeneration, setListGeneration] = useState(0);
  const reload = () => setListGeneration((value) => value + 1);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the app's files from the environment when it opens and after a change
  useEffect(() => {
    let current = true;
    void runAtomCommand(
      appAtomRegistry,
      agentAppsEnvironment.listFiles,
      { environmentId, input: { id: appId } },
      { reportFailure: false },
    ).then((result) => {
      if (!current) return;
      if (result._tag === "Failure") {
        setError(agentAppErrorText(squashAtomCommandFailure(result)));
        return;
      }
      setError(null);
      setFiles(result.value.files);
    });
    return () => {
      current = false;
    };
  }, [
    environmentId,
    appId,
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- An upload, a delete, or a change from another client lists the files again.
    listGeneration,
    fileCount,
  ]);

  const remove = async (name: string) => {
    setBusy(true);
    const result = await deleteFile({ environmentId, input: { id: app.id, name } });
    setBusy(false);
    if (result._tag === "Failure") {
      setError(agentAppErrorText(squashAtomCommandFailure(result), m));
      return;
    }
    toastManager.add({ type: "success", title: gt`Deleted ${{ name }}` });
    reload();
  };

  return (
    <section className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <h3 className="flex-1 font-medium text-sm">
          <T>Files</T>
        </h3>
        <Button
          type="button"
          size="xs"
          variant="outline"
          disabled={!canWrite || busy}
          onClick={() => inputRef.current?.click()}
        >
          <UploadIcon />
          <T>Upload</T>
        </Button>
        <input
          ref={inputRef}
          type="file"
          hidden
          onChange={async (event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (!file) return;
            setBusy(true);
            const uploaded = await uploadAgentAppFile(environmentId, app.id, file);
            setBusy(false);
            if (uploaded) reload();
          }}
        />
      </div>
      {error ? (
        <p aria-live="polite" className="text-destructive-foreground text-xs">
          {error}
        </p>
      ) : null}
      {files === null ? null : files.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          <T>No files yet.</T>
        </p>
      ) : (
        <ul className="flex flex-col divide-y divide-border rounded-lg border border-border">
          {files.map((file) => (
            <li key={file.name} className="flex items-center gap-3 px-3 py-1.5 text-sm">
              <span className="min-w-0 flex-1 truncate">{file.name}</span>
              <span className="shrink-0 text-muted-foreground text-xs tabular-nums">
                {formatBytes(file.sizeBytes)}
              </span>
              <span className="shrink-0 text-muted-foreground text-xs tabular-nums">
                {new Date(file.uploadedAt).toLocaleDateString()}
              </span>
              {downloadable ? (
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  aria-label={gt`Download ${{ name: file.name }}`}
                  onClick={() => void downloadAgentAppFile(environmentId, app.id, file.name)}
                >
                  <DownloadIcon />
                </Button>
              ) : null}
              <Button
                type="button"
                size="icon-xs"
                variant="ghost-destructive"
                aria-label={gt`Delete ${{ name: file.name }}`}
                disabled={!canWrite || busy}
                onClick={() => void remove(file.name)}
              >
                <Trash2Icon />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function StoredDataSection({
  environmentId,
  app,
  canWrite,
  onCleared,
}: {
  readonly environmentId: EnvironmentId;
  readonly app: AgentAppSummary;
  readonly canWrite: boolean;
  readonly onCleared: (() => void) | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const appId = app.id;
  const clearData = useAtomCommand(agentAppsEnvironment.clearData, { reportFailure: false });
  const [info, setInfo] = useState<AgentAppDataInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads what the app has stored from the environment when Manage opens
  useEffect(() => {
    let current = true;
    void runAtomCommand(
      appAtomRegistry,
      agentAppsEnvironment.dataInfo,
      { environmentId, input: { id: appId } },
      { reportFailure: false },
    ).then((result) => {
      if (!current) return;
      if (result._tag === "Failure") {
        setError(agentAppErrorText(squashAtomCommandFailure(result)));
      } else setInfo(result.value);
    });
    return () => {
      current = false;
    };
  }, [environmentId, appId]);

  const clear = async () => {
    setBusy(true);
    setError(null);
    const result = await clearData({ environmentId, input: { id: appId } });
    setBusy(false);
    setConfirming(false);
    if (result._tag === "Failure") {
      setError(agentAppErrorText(squashAtomCommandFailure(result), m));
      return;
    }
    setInfo({ collections: [], sizeBytes: 0 });
    toastManager.add({ type: "success", title: gt`Stored data cleared` });
    onCleared?.();
  };
  // An archive counts in the size, but is not a collection.
  const stored = info !== null && (info.collections.length > 0 || info.sizeBytes > 0);

  return (
    <section className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <h3 className="flex-1 font-medium text-sm">
          <T>Stored data</T>
        </h3>
        {stored ? (
          <>
            <span className="text-muted-foreground text-xs tabular-nums">
              {formatBytes(info.sizeBytes)}
            </span>
            <Button
              type="button"
              size="xs"
              variant="outline"
              disabled={!canWrite || busy}
              onClick={() => setConfirming(true)}
            >
              <Trash2Icon />
              <T>Clear data</T>
            </Button>
          </>
        ) : null}
      </div>
      {error ? (
        <p aria-live="polite" className="text-destructive-foreground text-xs">
          {error}
        </p>
      ) : null}
      {stored && info.collections.length === 0 ? null : stored ? (
        <ul className="flex flex-col divide-y divide-border rounded-lg border border-border">
          {info.collections.map((collection) => (
            <li key={collection.name} className="flex items-center gap-3 px-3 py-1.5 text-sm">
              <span className="min-w-0 flex-1 truncate">{collection.name}</span>
              <span className="shrink-0 text-muted-foreground text-xs tabular-nums">
                {gt`Entries: ${{ count: collection.count }}`}
              </span>
            </li>
          ))}
        </ul>
      ) : info ? (
        <p className="text-muted-foreground text-sm">
          <T>This app has not stored anything yet.</T>
        </p>
      ) : null}
      <AlertDialog open={confirming} onOpenChange={(next) => !busy && setConfirming(next)}>
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>
              <T>
                Clear the data of “<Var>{app.name}</Var>”?
              </T>
            </AlertDialogTitle>
            <AlertDialogDescription>
              <T>
                Everything this app has stored is deleted. The app, its files and its credentials
                stay. This cannot be undone.
              </T>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" disabled={busy} />}>
              <T>Cancel</T>
            </AlertDialogClose>
            <Button variant="destructive" disabled={busy} onClick={() => void clear()}>
              {busy ? gt`Clearing…` : gt`Clear data`}
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </section>
  );
}

/** Each permission in plain words, with a switch that gives or withdraws it. */
function PermissionsSection({
  permissions,
  models,
  disabled,
  onChange,
}: {
  readonly permissions: ReadonlyArray<AgentAppPermission>;
  readonly models: ReadonlyArray<string>;
  readonly disabled: boolean;
  readonly onChange: (permissions: ReadonlyArray<AgentAppPermission>, allowed: boolean) => void;
}) {
  const m = useMessages();
  const archiveAllowed = permissions.includes("archive");
  return (
    <section className="flex flex-col gap-2">
      <h3 className="font-medium text-sm">
        <T>Permissions</T>
      </h3>
      {AgentAppPermission.literals.map((permission) => {
        const { title, detail } = agentAppPermissionText(permission, m);
        const id = `agent-app-permission-${permission}`;
        return (
          <div key={permission} className="flex items-start gap-2">
            <Switch
              id={id}
              aria-describedby={`${id}-detail`}
              checked={permissions.includes(permission)}
              disabled={disabled || (permission !== "archive" && !archiveAllowed)}
              onCheckedChange={(checked) =>
                onChange(
                  AgentAppPermission.literals.filter((other) =>
                    other === permission ? checked : permissions.includes(other),
                  ),
                  checked,
                )
              }
            />
            <span className="flex flex-col gap-0.5">
              <Label htmlFor={id}>{title}</Label>
              <span id={`${id}-detail`} className="text-muted-foreground text-xs">
                {detail}
              </span>
            </span>
          </div>
        );
      })}
      <p className="text-muted-foreground text-xs">
        {models.length > 0 ? (
          <>
            <T>
              AI model: <Var>{models.join(", ")}</Var>.
            </T>{" "}
          </>
        ) : null}
        <T>
          Withdrawing a permission stops the work that needs it. What is already stored stays until
          you clear the data.
        </T>
      </p>
    </section>
  );
}

function ManageForm({
  environmentId,
  app,
  manifest,
  onDataCleared,
  onDeleted,
}: {
  readonly environmentId: EnvironmentId;
  readonly app: AgentAppSummary;
  readonly manifest: AgentAppManifest | null;
  readonly onDataCleared: (() => void) | undefined;
  readonly onDeleted: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const save = useAtomCommand(agentAppsEnvironment.save, { reportFailure: false });
  const canWrite = useAtomValue(agentAppsEnvironment.save.permissionAtom(environmentId));
  const projects = useProjects();
  const sourceShell = useThreadShell(
    app.sourceThreadId === undefined ? null : scopeThreadRef(environmentId, app.sourceThreadId),
  );
  const [name, setName] = useState(app.name);
  const [description, setDescription] = useState(app.description);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const changed = name.trim() !== app.name || description.trim() !== app.description;

  /** Saves the stored document with these changes; the server keeps an omitted permission list. */
  const saveApp = async (
    patch: {
      readonly name?: string;
      readonly description?: string;
      readonly agents?: boolean;
      readonly permissions?: ReadonlyArray<AgentAppPermission>;
      readonly agentProjectId?: ProjectId | null;
    },
    successTitle: string,
  ) => {
    if (manifest === null) return;
    setBusy(true);
    setError(null);
    const result = await save({
      environmentId,
      input: {
        id: app.id,
        name: patch.name ?? app.name,
        description: patch.description ?? app.description,
        document: manifest.document,
        hosts: manifest.hosts,
        credentials: manifest.credentials,
        agents: patch.agents ?? app.agents === true,
        ...(patch.permissions === undefined ? {} : { permissions: patch.permissions }),
        ...(patch.agentProjectId === undefined ? {} : { agentProjectId: patch.agentProjectId }),
        ...(manifest.sourceThreadId === undefined
          ? {}
          : { sourceThreadId: manifest.sourceThreadId }),
      },
    });
    setBusy(false);
    if (result._tag === "Failure") {
      setError(agentAppErrorText(squashAtomCommandFailure(result), m));
      return;
    }
    toastManager.add({ type: "success", title: successTitle });
  };
  const saveDetails = async () => {
    if (!changed || name.trim() === "") return;
    await saveApp(
      { name: name.trim(), description: description.trim() },
      gt`Saved ${{ name: name.trim() }}`,
    );
  };
  const agentsSupported = agentAppsVersion(environmentId) >= 3;
  const environmentProjects = projects.filter((project) => project.environmentId === environmentId);
  const sourceProjectId = sourceShell?.projectId ?? null;

  return (
    <>
      <DialogHeader>
        <DialogTitle>
          <T>
            Manage <Var>{app.name}</Var>
          </T>
        </DialogTitle>
      </DialogHeader>
      <DialogPanel>
        <div className="flex flex-col gap-5">
          <form
            className="flex flex-col gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              void saveDetails();
            }}
          >
            <div className="grid gap-1.5">
              <Label htmlFor="agent-app-name">
                <T>Name</T>
              </Label>
              <Input
                id="agent-app-name"
                value={name}
                maxLength={80}
                disabled={!canWrite || busy}
                onChange={(event) => setName(event.target.value)}
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="agent-app-description">
                <T>Description</T>
              </Label>
              <Input
                id="agent-app-description"
                value={description}
                maxLength={300}
                disabled={!canWrite || busy}
                onChange={(event) => setDescription(event.target.value)}
              />
            </div>
            {error ? (
              <p aria-live="polite" className="text-destructive-foreground text-xs">
                {error}
              </p>
            ) : null}
            <div>
              <Button
                type="submit"
                size="sm"
                disabled={!canWrite || busy || !changed || manifest === null}
              >
                {busy ? gt`Saving…` : gt`Save name and description`}
              </Button>
            </div>
          </form>
          <section className="flex flex-col gap-2">
            <h3 className="font-medium text-sm">
              <T>Allowed hosts</T>
            </h3>
            {app.hosts.length === 0 ? (
              <p className="text-muted-foreground text-sm">
                <T>This app cannot send requests to any website.</T>
              </p>
            ) : (
              <ul className="flex flex-wrap gap-1.5">
                {app.hosts.map((host) => (
                  <li
                    key={host}
                    className="flex items-center gap-1.5 rounded-md border border-border px-2 py-0.5 font-mono text-sm"
                  >
                    <GlobeIcon aria-hidden className="size-3.5 text-muted-foreground" />
                    {host}
                  </li>
                ))}
              </ul>
            )}
            <p className="text-muted-foreground text-xs">
              <T>
                Requests and credentials go only to these hosts. To change them, ask the agent to
                update the app in chat and approve the new version.
              </T>
            </p>
          </section>
          <section className="flex flex-col gap-2">
            <h3 className="font-medium text-sm">
              <T>Credentials</T>
            </h3>
            {app.credentials.length === 0 ? (
              <p className="text-muted-foreground text-sm">
                <T>This app needs no credentials.</T>
              </p>
            ) : (
              <>
                <ul className="flex flex-col gap-3">
                  {app.credentials.map((credential) => (
                    <CredentialRow
                      key={credential.name}
                      environmentId={environmentId}
                      app={app}
                      name={credential.name}
                      label={credential.label}
                      isSet={
                        app.credentialStatus.find((status) => status.name === credential.name)
                          ?.set === true
                      }
                      canWrite={canWrite}
                    />
                  ))}
                </ul>
                <p className="text-muted-foreground text-xs">
                  <T>Values are stored on the environment and never shown again.</T>
                </p>
              </>
            )}
          </section>
          {agentAppsVersion(environmentId) >= AGENT_UI_ARCHIVE_VERSION &&
          (app.permissions.length > 0 ||
            (manifest !== null && agentAppUsesArchive(manifest.document))) ? (
            <PermissionsSection
              permissions={app.permissions}
              models={
                manifest === null ? [] : agentAppModelNames(manifest.document, app.agentModel)
              }
              disabled={!canWrite || busy || manifest === null}
              onChange={(permissions, allowed) =>
                void saveApp(
                  { permissions },
                  allowed ? gt`Permission given` : gt`Permission withdrawn`,
                )
              }
            />
          ) : null}
          {agentsSupported ? (
            <section className="flex flex-col gap-2">
              <h3 className="font-medium text-sm">
                <T>AI agents</T>
              </h3>
              <div className="flex items-start gap-2">
                <Switch
                  id="agent-app-agents"
                  checked={app.agents === true}
                  disabled={!canWrite || busy || manifest === null}
                  onCheckedChange={(checked) =>
                    void saveApp(
                      { agents: checked },
                      checked ? gt`Agents allowed` : gt`Agents stopped`,
                    )
                  }
                />
                <span className="flex flex-col gap-0.5">
                  <Label htmlFor="agent-app-agents">
                    <T>Allow this app to start AI agents</T>
                  </Label>
                  <span className="text-muted-foreground text-xs">
                    <T>
                      Background jobs can search the web. They cannot open chats or read project
                      files.
                    </T>
                  </span>
                </span>
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="agent-app-project">
                  <T>Project for its agents</T>
                </Label>
                <NativeSelect
                  id="agent-app-project"
                  value={app.agentProjectId ?? ""}
                  disabled={!canWrite || busy || manifest === null}
                  onChange={(event) => {
                    const next = event.target.value;
                    void saveApp(
                      { agentProjectId: next === "" ? null : ProjectId.make(next) },
                      gt`Project saved`,
                    );
                  }}
                >
                  <option value="">
                    {sourceProjectId === null
                      ? gt`None chosen`
                      : gt`The project it was made in (${{
                          project:
                            environmentProjects.find((project) => project.id === sourceProjectId)
                              ?.title ?? sourceProjectId,
                        }})`}
                  </option>
                  {environmentProjects.map((project) => (
                    <option key={project.id} value={project.id}>
                      {project.title}
                    </option>
                  ))}
                </NativeSelect>
              </div>
              <AgentAppAgentField environmentId={environmentId} app={app} manifest={manifest} />
            </section>
          ) : null}
          {agentAppsVersion(environmentId) >= AGENT_UI_RECORDS_VERSION ? (
            <StoredDataSection
              environmentId={environmentId}
              app={app}
              canWrite={canWrite}
              onCleared={onDataCleared}
            />
          ) : null}
          <FilesSection environmentId={environmentId} app={app} canWrite={canWrite} />
          {canWrite ? null : (
            <p className="text-muted-foreground text-sm">
              <T>Your session on this environment cannot change apps.</T>
            </p>
          )}
        </div>
      </DialogPanel>
      <DialogFooter>
        <Button
          type="button"
          variant="destructive-outline"
          className="me-auto"
          disabled={!canWrite}
          onClick={() => setConfirmDelete(true)}
        >
          <T>Delete app</T>
        </Button>
        {agentAppsVersion(environmentId) >= AGENT_APP_ZIP_VERSION ? (
          <Button type="button" variant="outline" onClick={() => setIsExporting(true)}>
            <DownloadIcon />
            {gt({ context: "verb, saves an app as a ZIP file" })`Export`}
          </Button>
        ) : null}
        <DialogClose render={<Button type="button" variant="outline" />}>
          <T>Done</T>
        </DialogClose>
      </DialogFooter>
      <AgentAppExportDialog
        environmentId={environmentId}
        app={app}
        open={isExporting}
        onOpenChange={setIsExporting}
      />
      <AgentAppDeleteDialog
        environmentId={environmentId}
        app={app}
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        onDeleted={onDeleted}
      />
    </>
  );
}

/** Name, description, hosts, credentials, stored data and files of a saved app. */
export function AgentAppManageDialog({
  environmentId,
  app,
  manifest,
  open,
  onOpenChange,
  onDataCleared,
  onDeleted,
}: {
  readonly environmentId: EnvironmentId;
  readonly app: AgentAppSummary;
  readonly manifest: AgentAppManifest | null;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** Lets an open app read its now empty data again. */
  readonly onDataCleared?: () => void;
  readonly onDeleted: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup className="max-w-lg">
        <ManageForm
          environmentId={environmentId}
          app={app}
          manifest={manifest}
          onDataCleared={onDataCleared}
          onDeleted={onDeleted}
        />
      </DialogPopup>
    </Dialog>
  );
}
