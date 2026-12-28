import {
  AGENT_APP_LARGE_FILE_MAX_BYTES,
  AGENT_APP_MAX_FILES,
  AGENT_APP_RPC_UPLOAD_MAX_BYTES,
  AGENT_APP_TOTAL_FILE_MAX_BYTES,
  isAgentAppZip,
  type AgentAppExport,
  type AgentAppId,
  type AgentAppPrepareExportInput,
  type EnvironmentId,
} from "@t3tools/contracts";
import { resolveAssetUrl } from "@t3tools/client-runtime/state/assets";
import { runAtomCommand, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { msg } from "gt-react";

import { formatBytes } from "../../lib/formatBytes";
import { m, type MessageResolver } from "../../betterT3/messages";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { agentAppsEnvironment } from "../../state/agentApps";
import { environmentServerConfigsAtom } from "../../state/server";
import { readPreparedConnection } from "../../state/session";
import { toastManager } from "../ui/toast";
import { agentAppErrorText } from "./agentApps.logic";

const run = <W, A, E>(command: Parameters<typeof runAtomCommand<W, A, E>>[1], input: W) =>
  runAtomCommand(appAtomRegistry, command, input, { reportFailure: false });

/** The environment's `agentAppsVersion`; 2 moves files over HTTP. */
export function agentAppsVersion(environmentId: EnvironmentId): number {
  return (
    appAtomRegistry.get(environmentServerConfigsAtom).get(environmentId)?.environment.capabilities
      .agentAppsVersion ?? 0
  );
}

function readBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const url = String(reader.result);
      resolve(url.slice(url.indexOf(",") + 1));
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

/** Version 1 servers: the base64 RPC, capped at 10 MB. */
async function uploadOverRpc(environmentId: EnvironmentId, appId: AgentAppId, file: File) {
  if (file.size > AGENT_APP_RPC_UPLOAD_MAX_BYTES) {
    return m(
      msg`This environment takes app files up to ${{ limit: formatBytes(AGENT_APP_RPC_UPLOAD_MAX_BYTES) }}. Update T3 Code there for larger ones.`,
    );
  }
  const dataBase64 = await readBase64(file).catch(() => null);
  if (dataBase64 === null) return m(msg("The file could not be read."));
  const result = await run(agentAppsEnvironment.uploadFile, {
    environmentId,
    input: {
      id: appId,
      name: file.name.slice(0, 120),
      mimeType: (file.type || "application/octet-stream").slice(0, 200),
      dataBase64,
    },
  });
  return result._tag === "Failure" ? agentAppErrorText(squashAtomCommandFailure(result)) : null;
}

/** Why the environment refused an upload, by status; its own text when it sent one. */
function uploadStatusText(status: number, body: string): string {
  const detail = body.trim().slice(0, 300);
  switch (status) {
    case 413:
      return detail || m(msg("The file is larger than this app may store."));
    case 404:
      return m(msg("The upload link expired or the app was deleted. Try again."));
    case 400:
      return detail || m(msg("The environment refused the file."));
    default:
      return m(msg`The upload failed (${{ status }}).`);
  }
}

/** Version 2 servers: a signed POST of the file's bytes, streamed from disk with progress. */
async function uploadOverHttp(input: {
  readonly environmentId: EnvironmentId;
  readonly appId: AgentAppId;
  readonly file: File;
  readonly signal: AbortSignal;
  readonly onProgress: (sent: number) => void;
}): Promise<string | null> {
  const { environmentId, appId, file } = input;
  const listed = await run(agentAppsEnvironment.listFiles, { environmentId, input: { id: appId } });
  if (listed._tag === "Success") {
    const others = listed.value.files.filter((existing) => existing.name !== file.name);
    const used = others.reduce((total, existing) => total + existing.sizeBytes, 0);
    if (others.length >= AGENT_APP_MAX_FILES) {
      return m(msg`An app keeps up to ${{ count: AGENT_APP_MAX_FILES }} files. Delete some first.`);
    }
    if (!isAgentAppZip(file.name) && used + file.size > AGENT_APP_TOTAL_FILE_MAX_BYTES) {
      return m(
        msg`Not enough room: this app's files may use ${{ limit: formatBytes(AGENT_APP_TOTAL_FILE_MAX_BYTES) }} together, and ${{ used: formatBytes(used) }} are in use.`,
      );
    }
  }
  const prepared = await run(agentAppsEnvironment.prepareUpload, {
    environmentId,
    input: {
      id: appId,
      name: file.name.slice(0, 120),
      mimeType: (file.type || "application/octet-stream").slice(0, 200),
      sizeBytes: file.size,
    },
  });
  if (prepared._tag === "Failure") return agentAppErrorText(squashAtomCommandFailure(prepared));
  const connection = readPreparedConnection(environmentId);
  const url = connection
    ? resolveAssetUrl(connection.httpBaseUrl, prepared.value.relativeUrl)
    : null;
  if (url === null) return m(msg("This environment is not connected."));
  if (input.signal.aborted) return m(msg("Upload cancelled"));
  const xhr = new XMLHttpRequest();
  return new Promise<string | null>((resolve) => {
    xhr.open(prepared.value.method, url, true);
    for (const [name, value] of Object.entries(prepared.value.headers)) {
      xhr.setRequestHeader(name, value);
    }
    xhr.upload.addEventListener("progress", (event) => input.onProgress(event.loaded));
    xhr.addEventListener("load", () =>
      resolve(
        xhr.status === 201 || xhr.status === 200
          ? null
          : uploadStatusText(xhr.status, xhr.responseText),
      ),
    );
    xhr.addEventListener("error", () =>
      resolve(m(msg("The connection dropped during the upload."))),
    );
    xhr.addEventListener("abort", () => resolve(m(msg("Upload cancelled"))));
    input.signal.addEventListener("abort", () => xhr.abort(), { once: true });
    // A File is sent from disk as the request streams; it is never read into memory here.
    xhr.send(file);
  });
}

/** Uploads a file to an app; refuses one over the limits before sending anything. Null when stored. */
export async function sendAgentAppFile(input: {
  readonly environmentId: EnvironmentId;
  readonly appId: AgentAppId;
  readonly file: File;
  readonly signal: AbortSignal;
  readonly onProgress: (percent: number) => void;
}): Promise<string | null> {
  const { environmentId, appId, file, signal, onProgress } = input;
  if (agentAppsVersion(environmentId) < 2) return uploadOverRpc(environmentId, appId, file);
  if (!isAgentAppZip(file.name) && file.size > AGENT_APP_LARGE_FILE_MAX_BYTES) {
    return m(msg`Apps take files up to ${{ limit: formatBytes(AGENT_APP_LARGE_FILE_MAX_BYTES) }}.`);
  }
  let shownPercent = -1;
  return uploadOverHttp({
    environmentId,
    appId,
    file,
    signal,
    onProgress: (sent) => {
      const percent = file.size === 0 ? 100 : Math.floor((sent / file.size) * 100);
      if (percent === shownPercent) return;
      shownPercent = percent;
      onProgress(percent);
    },
  });
}

/** Uploads a file to an app with a progress toast that can cancel it. True when it was stored. */
export async function uploadAgentAppFile(
  environmentId: EnvironmentId,
  appId: AgentAppId,
  file: File,
): Promise<boolean> {
  const name = file.name;
  const controller = new AbortController();
  const total = formatBytes(file.size);
  const toastId = toastManager.add({
    type: "loading",
    title: m(msg`Uploading ${{ name }}`),
    description: total,
    timeout: 0,
    actionProps: { children: m(msg("Cancel")), onClick: () => controller.abort() },
  });
  const failure = await sendAgentAppFile({
    environmentId,
    appId,
    file,
    signal: controller.signal,
    onProgress: (percent) =>
      toastManager.update(toastId, { description: m(msg`${{ percent }}% of ${{ total }}`) }),
  });
  toastManager.update(
    toastId,
    failure === null
      ? {
          type: "success",
          title: m(msg`Attached ${{ name }}`),
          description: total,
          timeout: 4_000,
          actionProps: undefined,
        }
      : {
          type: controller.signal.aborted ? "info" : "error",
          title: controller.signal.aborted
            ? m(msg`Stopped uploading ${{ name }}`)
            : m(msg`Could not attach ${{ name }}`),
          description: controller.signal.aborted ? undefined : failure,
          timeout: 6_000,
          actionProps: undefined,
        },
  );
  return failure === null;
}

/** Saves what a short-lived link of the environment sends. False when there is no connection to it. */
function saveFromEnvironment(environmentId: EnvironmentId, relativeUrl: string, name: string) {
  const connection = readPreparedConnection(environmentId);
  const url = connection ? resolveAssetUrl(connection.httpBaseUrl, relativeUrl) : null;
  if (url === null) return false;
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.rel = "noopener";
  link.click();
  return true;
}

/** Downloads an app file through a short-lived link (version 2 environments). */
export async function downloadAgentAppFile(
  environmentId: EnvironmentId,
  appId: AgentAppId,
  name: string,
): Promise<void> {
  const prepared = await run(agentAppsEnvironment.prepareDownload, {
    environmentId,
    input: { id: appId, name },
  });
  if (
    prepared._tag === "Success" &&
    saveFromEnvironment(environmentId, prepared.value.relativeUrl, name)
  ) {
    return;
  }
  toastManager.add({
    type: "error",
    title: m(msg`Could not download ${{ name }}`),
    ...(prepared._tag === "Failure"
      ? { description: agentAppErrorText(squashAtomCommandFailure(prepared)) }
      : {}),
  });
}

/** Downloads an app as a ZIP file. Why that did not start, else null. */
export async function exportAgentApp(
  environmentId: EnvironmentId,
  appId: AgentAppId,
  include: Omit<AgentAppPrepareExportInput, "id">,
  resolve: MessageResolver,
): Promise<string | null> {
  const prepared = await run(agentAppsEnvironment.prepareExport, {
    environmentId,
    input: { id: appId, ...include },
  });
  if (prepared._tag === "Failure") {
    return agentAppErrorText(squashAtomCommandFailure(prepared), resolve);
  }
  const { fileName: name, relativeUrl } = prepared.value;
  if (!saveFromEnvironment(environmentId, relativeUrl, name)) {
    return resolve(msg("This environment is not connected."));
  }
  toastManager.add({ type: "success", title: resolve(msg`Downloading ${{ name }}`) });
  return null;
}

/** Uploads an exported app's file and has the environment take over the entries and files in it. */
async function importAgentAppContents(input: Parameters<typeof sendAgentAppFile>[0]) {
  const failure = await sendAgentAppFile(input);
  if (failure !== null || input.signal.aborted) return failure;
  const { appId, environmentId, file } = input;
  const result = await run(agentAppsEnvironment.importContents, {
    environmentId,
    input: { id: appId, name: file.name },
  });
  return result._tag === "Failure" ? agentAppErrorText(squashAtomCommandFailure(result)) : null;
}

/** Adds an exported app with the entries and files in its ZIP file, or leaves nothing of it behind. */
export async function importAgentApp(input: {
  readonly environmentId: EnvironmentId;
  readonly app: AgentAppExport;
  readonly file: File;
  readonly signal: AbortSignal;
  readonly onProgress: (percent: number) => void;
}): Promise<{ readonly appId: AgentAppId } | { readonly failure: string }> {
  const { app, environmentId, onProgress, signal } = input;
  const { name, description, document, hosts, agents, permissions, credentials, contents } = app;
  const saved = await run(agentAppsEnvironment.save, {
    environmentId,
    input: { name, description, document, hosts, agents, permissions, credentials },
  });
  if (saved._tag === "Failure") {
    return { failure: agentAppErrorText(squashAtomCommandFailure(saved)) };
  }
  const appId = saved.value.id;
  let failure: string | null = null;
  if (contents.records + contents.files > 0 && !signal.aborted) {
    // The user may have given the file a name an app cannot store. The upload only lives for the import.
    const file = new File([input.file], "import.zip", { type: "application/zip" });
    failure = await importAgentAppContents({ environmentId, appId, file, signal, onProgress });
  }
  if (failure === null && !signal.aborted) return { appId };
  await run(agentAppsEnvironment.delete, { environmentId, input: { id: appId } });
  return { failure: failure ?? m(msg("Import cancelled")) };
}

/** Brings the archive of an imported app into it. The app then shows what it holds and asks to confirm. */
export async function uploadAgentAppArchive(
  environmentId: EnvironmentId,
  appId: AgentAppId,
  file: File,
): Promise<void> {
  if (!(await uploadAgentAppFile(environmentId, appId, file))) return;
  const result = await run(agentAppsEnvironment.archiveCommand, {
    environmentId,
    input: {
      id: appId,
      command: { action: "preview", file: file.name.slice(0, 120), people: [] },
    },
  });
  if (result._tag === "Success") return;
  toastManager.add({
    type: "error",
    title: m(msg`Could not read ${{ name: file.name }}`),
    description: agentAppErrorText(squashAtomCommandFailure(result)),
  });
}
