import {
  AGENT_APP_LARGE_FILE_MAX_BYTES,
  AGENT_APP_MAX_FILES,
  AGENT_APP_RPC_UPLOAD_MAX_BYTES,
  AGENT_APP_TOTAL_FILE_MAX_BYTES,
  type AgentAppId,
  type EnvironmentId,
} from "@t3tools/contracts";
import { resolveAssetUrl } from "@t3tools/client-runtime/state/assets";
import { runAtomCommand, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { msg } from "gt-react";

import { formatBytes } from "../../lib/formatBytes";
import { m } from "../../i18n/messages";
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
    if (used + file.size > AGENT_APP_TOTAL_FILE_MAX_BYTES) {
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

/**
 * Uploads a file to an app with a progress toast that can cancel it; refuses one over the limits
 * before sending anything. Resolves true when the file was stored.
 */
export async function uploadAgentAppFile(
  environmentId: EnvironmentId,
  appId: AgentAppId,
  file: File,
): Promise<boolean> {
  const name = file.name;
  const http = agentAppsVersion(environmentId) >= 2;
  if (http && file.size > AGENT_APP_LARGE_FILE_MAX_BYTES) {
    toastManager.add({
      type: "error",
      title: m(msg`${{ name }} is too large`),
      description: m(
        msg`Apps take files up to ${{ limit: formatBytes(AGENT_APP_LARGE_FILE_MAX_BYTES) }}.`,
      ),
    });
    return false;
  }
  const controller = new AbortController();
  const total = formatBytes(file.size);
  const toastId = toastManager.add({
    type: "loading",
    title: m(msg`Uploading ${{ name }}`),
    description: total,
    timeout: 0,
    actionProps: { children: m(msg("Cancel")), onClick: () => controller.abort() },
  });
  let shownPercent = -1;
  const failure = http
    ? await uploadOverHttp({
        environmentId,
        appId,
        file,
        signal: controller.signal,
        onProgress: (sent) => {
          const percent = file.size === 0 ? 100 : Math.floor((sent / file.size) * 100);
          if (percent === shownPercent) return;
          shownPercent = percent;
          toastManager.update(toastId, {
            description: m(msg`${{ percent }}% of ${{ total }}`),
          });
        },
      })
    : await uploadOverRpc(environmentId, appId, file);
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
  const connection = readPreparedConnection(environmentId);
  const url =
    prepared._tag === "Success" && connection
      ? resolveAssetUrl(connection.httpBaseUrl, prepared.value.relativeUrl)
      : null;
  if (url === null) {
    toastManager.add({
      type: "error",
      title: m(msg`Could not download ${{ name }}`),
      ...(prepared._tag === "Failure"
        ? { description: agentAppErrorText(squashAtomCommandFailure(prepared)) }
        : {}),
    });
    return;
  }
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.rel = "noopener";
  link.click();
}
