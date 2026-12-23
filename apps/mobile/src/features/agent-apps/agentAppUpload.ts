import { resolveAssetUrl } from "@t3tools/client-runtime/state/assets";
import { runAtomCommand, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type {
  AgentAppFile,
  AgentAppId,
  AgentAppPrepareExportInput,
  EnvironmentId,
} from "@t3tools/contracts";
import type { AtomRegistry } from "effect/reactivity";
import * as Option from "effect/Option";
import { msg } from "gt-react-native";

import * as Dialog from "../../components/ui/Dialog";
import { m } from "../../betterT3/messages";
import { removeDocumentPickerCacheFiles } from "../../lib/composerImages";
import { beginForegroundHandoff } from "../../lib/foreground-handoff";
import { agentAppsEnvironment } from "../../state/agentApps";
import { serverEnvironment } from "../../state/server";
import { environmentSession } from "../../state/session";
import {
  agentAppErrorText,
  agentAppUploadRefusal,
  agentAppUploadStatusError,
} from "./agentApps.logic";

export interface AgentAppUploadOptions {
  /** From 0 to 1, as bytes reach the environment. */
  readonly onProgress?: (fraction: number) => void;
  readonly signal?: AbortSignal;
}

// Failures already shown to the user, so the caller does not alert them twice.
const alerted = new WeakSet<Error>();

function alertAndFail(title: string, detail?: string): never {
  Dialog.alert(title, detail);
  const error = new Error(title);
  alerted.add(error);
  throw error;
}

async function runCommand<W, A, E>(
  registry: AtomRegistry.AtomRegistry,
  command: Parameters<typeof runAtomCommand<W, A, E>>[1],
  input: W,
  name: string,
): Promise<A> {
  const result = await runAtomCommand(registry, command, input, { reportFailure: false });
  if (result._tag === "Failure") {
    alertAndFail(
      m(msg`Could not attach ${{ name }}`),
      agentAppErrorText(squashAtomCommandFailure(result)),
    );
  }
  return (result as { readonly value: A }).value;
}

/** Version 2: a signed URL on the environment's HTTP origin, then the file streamed from disk. */
async function uploadOverHttp(
  registry: AtomRegistry.AtomRegistry,
  environmentId: EnvironmentId,
  appId: AgentAppId,
  asset: {
    readonly uri: string;
    readonly name: string;
    readonly mimeType: string;
    readonly size: number;
  },
  options: AgentAppUploadOptions,
): Promise<void> {
  const prepared = await runCommand(
    registry,
    agentAppsEnvironment.prepareUpload,
    {
      environmentId,
      input: { id: appId, name: asset.name, mimeType: asset.mimeType, sizeBytes: asset.size },
    },
    asset.name,
  );
  // Resolved at transfer time, as attachment uploads do; a reconnect may change the base URL.
  const connection = registry.get(environmentSession.preparedConnectionValueAtom(environmentId));
  const url = Option.isNone(connection)
    ? null
    : resolveAssetUrl(connection.value.httpBaseUrl, prepared.relativeUrl);
  if (url === null) alertAndFail(m(msg("The environment is not connected.")));
  const { File, UploadType } = await import("expo-file-system");
  const result = await new File(asset.uri).upload(url, {
    httpMethod: prepared.method,
    uploadType: UploadType.BINARY_CONTENT,
    headers: prepared.headers,
    ...(options.signal ? { signal: options.signal } : {}),
    // Native events carry Int64 counts, which expo-modules-jsi delivers as BigInt despite the `number` type.
    onProgress: ({ bytesSent, totalBytes }) => {
      const total = Number(totalBytes);
      if (total > 0) options.onProgress?.(Number(bytesSent) / total);
    },
  });
  const failure = agentAppUploadStatusError(result.status, asset.name);
  if (failure !== null) alertAndFail(m(msg`Could not attach ${{ name: asset.name }}`), failure);
}

/** Version 1: the base64 RPC, for files up to its 10 MB cap. */
async function uploadOverRpc(
  registry: AtomRegistry.AtomRegistry,
  environmentId: EnvironmentId,
  appId: AgentAppId,
  asset: { readonly uri: string; readonly name: string; readonly mimeType: string },
): Promise<void> {
  const { File } = await import("expo-file-system");
  const dataBase64 = await new File(asset.uri).base64().catch(() => null);
  if (dataBase64 === null) alertAndFail(m(msg`Could not read ${{ name: asset.name }}`));
  await runCommand(
    registry,
    agentAppsEnvironment.uploadFile,
    {
      environmentId,
      input: {
        id: appId,
        name: asset.name,
        mimeType: asset.mimeType,
        dataBase64: dataBase64 ?? "",
      },
    },
    asset.name,
  );
}

/**
 * Picks one file and uploads it to an app, refusing one over the app's limits before any bytes
 * move. Resolves with the file's name, or null when the user cancels; rejects after alerting a
 * failure. A cancelled transfer rejects without an alert.
 */
export async function pickAndUploadAgentAppFile(
  registry: AtomRegistry.AtomRegistry,
  environmentId: EnvironmentId,
  appId: AgentAppId,
  options: AgentAppUploadOptions = {},
): Promise<string | null> {
  const { getDocumentAsync } = await import("expo-document-picker");
  const endHandoff = beginForegroundHandoff();
  const picked = await getDocumentAsync({ multiple: false, copyToCacheDirectory: true }).finally(
    endHandoff,
  );
  const picked0 = picked.canceled ? undefined : picked.assets[0];
  if (!picked0) return null;
  const version =
    registry.get(serverEnvironment.configValueAtom(environmentId))?.environment.capabilities
      .agentAppsVersion ?? 1;
  const asset = {
    uri: picked0.uri,
    name: picked0.name.slice(0, 120),
    mimeType: (picked0.mimeType || "application/octet-stream").slice(0, 200),
    size: picked0.size ?? 0,
  };
  try {
    const files: ReadonlyArray<AgentAppFile> =
      version >= 2
        ? (
            await runCommand(
              registry,
              agentAppsEnvironment.listFiles,
              { environmentId, input: { id: appId } },
              asset.name,
            )
          ).files
        : [];
    const refusal = agentAppUploadRefusal({
      name: asset.name,
      sizeBytes: asset.size,
      version,
      files,
    });
    if (refusal) alertAndFail(refusal.title, refusal.detail);
    if (version >= 2) await uploadOverHttp(registry, environmentId, appId, asset, options);
    else await uploadOverRpc(registry, environmentId, appId, asset);
    return asset.name;
  } catch (error) {
    if (!(error instanceof Error && alerted.has(error)) && !options.signal?.aborted) {
      Dialog.alert(
        m(msg`Could not attach ${{ name: asset.name }}`),
        error instanceof Error ? error.message : undefined,
      );
    }
    throw error;
  } finally {
    await removeDocumentPickerCacheFiles([asset.uri]);
  }
}

/** Fetches what a prepared link sends into a temporary copy and opens the share sheet to save it. */
async function shareFromEnvironment(
  registry: AtomRegistry.AtomRegistry,
  environmentId: EnvironmentId,
  relativeUrl: string,
  file: Pick<AgentAppFile, "name" | "mimeType">,
  signal: AbortSignal,
): Promise<void> {
  const connection = registry.get(environmentSession.preparedConnectionValueAtom(environmentId));
  const url = Option.isNone(connection)
    ? null
    : resolveAssetUrl(connection.value.httpBaseUrl, relativeUrl);
  if (url === null) {
    Dialog.alert(m(msg("The environment is not connected.")));
    return;
  }
  const { downloadAndShareAttachment } = await import("../../lib/attachmentDownload");
  await downloadAndShareAttachment({ url, attachment: file, signal }).catch((error: unknown) =>
    Dialog.alert(
      m(msg`Could not download ${{ name: file.name }}`),
      error instanceof Error ? error.message : undefined,
    ),
  );
}

/** Version 2: opens the share sheet for an app file. */
export async function downloadAgentAppFile(
  registry: AtomRegistry.AtomRegistry,
  environmentId: EnvironmentId,
  appId: AgentAppId,
  file: Pick<AgentAppFile, "name" | "mimeType">,
  signal: AbortSignal,
): Promise<void> {
  const result = await runAtomCommand(
    registry,
    agentAppsEnvironment.prepareDownload,
    { environmentId, input: { id: appId, name: file.name } },
    { reportFailure: false },
  );
  if (result._tag === "Failure") {
    Dialog.alert(
      m(msg`Could not download ${{ name: file.name }}`),
      agentAppErrorText(squashAtomCommandFailure(result)),
    );
    return;
  }
  await shareFromEnvironment(registry, environmentId, result.value.relativeUrl, file, signal);
}

/** Opens the share sheet for an app's ZIP file, with the stored entries and files as chosen. */
export async function exportAgentApp(
  registry: AtomRegistry.AtomRegistry,
  environmentId: EnvironmentId,
  input: AgentAppPrepareExportInput,
  signal: AbortSignal,
): Promise<void> {
  const result = await runAtomCommand(
    registry,
    agentAppsEnvironment.prepareExport,
    { environmentId, input },
    { reportFailure: false },
  );
  if (result._tag === "Failure") {
    Dialog.alert(
      m(msg("Could not export the app")),
      agentAppErrorText(squashAtomCommandFailure(result)),
    );
    return;
  }
  const { fileName, relativeUrl } = result.value;
  const file = { name: fileName, mimeType: "application/zip" };
  await shareFromEnvironment(registry, environmentId, relativeUrl, file, signal);
}
