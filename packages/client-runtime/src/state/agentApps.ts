import { type AgentAppArchiveCommandInput, WS_METHODS } from "@t3tools/contracts";
import { type Atom } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createAtomCommandScheduler,
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

const appCommandKey = (target: {
  readonly environmentId: string;
  readonly input: { readonly id?: string };
}) => JSON.stringify([target.environmentId, target.input.id ?? null]);

/**
 * Only assigning people and confirming keep their order. Everything else has its own queue, so stopping
 * an answer or an import never waits for a slow step such as reading an unknown format.
 */
const archiveCommandKey = (target: {
  readonly environmentId: string;
  readonly input: AgentAppArchiveCommandInput;
}) => {
  const { command, id } = target.input;
  return JSON.stringify([
    target.environmentId,
    id,
    command.action === "assign" ? "confirm" : command.action,
  ]);
};

/** The saved agent apps of each environment, and every `agentApps.*` RPC as a command. */
export function createAgentAppsEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  const mutationScheduler = createAtomCommandScheduler();
  const mutation = { mode: "serial" as const, key: appCommandKey };
  const archiveScheduler = createAtomCommandScheduler();

  return {
    list: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:agent-apps:list",
      tag: WS_METHODS.agentAppsSubscribe,
    }),
    get: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agent-apps:get",
      tag: WS_METHODS.agentAppsGet,
    }),
    save: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agent-apps:save",
      tag: WS_METHODS.agentAppsSave,
      scheduler: mutationScheduler,
      concurrency: mutation,
    }),
    delete: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agent-apps:delete",
      tag: WS_METHODS.agentAppsDelete,
      scheduler: mutationScheduler,
      concurrency: mutation,
    }),
    setCredential: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agent-apps:set-credential",
      tag: WS_METHODS.agentAppsSetCredential,
      scheduler: mutationScheduler,
      concurrency: mutation,
    }),
    clearCredential: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agent-apps:clear-credential",
      tag: WS_METHODS.agentAppsClearCredential,
      scheduler: mutationScheduler,
      concurrency: mutation,
    }),
    listFiles: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agent-apps:list-files",
      tag: WS_METHODS.agentAppsListFiles,
    }),
    uploadFile: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agent-apps:upload-file",
      tag: WS_METHODS.agentAppsUploadFile,
      scheduler: mutationScheduler,
      concurrency: mutation,
    }),
    readFileText: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agent-apps:read-file-text",
      tag: WS_METHODS.agentAppsReadFileText,
    }),
    deleteFile: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agent-apps:delete-file",
      tag: WS_METHODS.agentAppsDeleteFile,
      scheduler: mutationScheduler,
      concurrency: mutation,
    }),
    request: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agent-apps:request",
      tag: WS_METHODS.agentAppsRequest,
    }),
    /** Version 2: a signed URL to POST a file's bytes to, for files of any size. */
    prepareUpload: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agent-apps:prepare-upload",
      tag: WS_METHODS.agentAppsPrepareUpload,
    }),
    /** Version 2: a signed URL that downloads a file. */
    prepareDownload: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agent-apps:prepare-download",
      tag: WS_METHODS.agentAppsPrepareDownload,
    }),
    /** Version 8: a signed URL that downloads the app as a ZIP file, and what brings one back in. */
    prepareExport: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agent-apps:prepare-export",
      tag: WS_METHODS.agentAppsPrepareExport,
    }),
    importContents: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agent-apps:import-contents",
      tag: WS_METHODS.agentAppsImportContents,
      scheduler: mutationScheduler,
      concurrency: mutation,
    }),
    setPreferences: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agent-apps:set-preferences",
      tag: WS_METHODS.agentAppsSetPreferences,
      scheduler: mutationScheduler,
      concurrency: mutation,
    }),
    cancelAgent: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agent-apps:cancel-agent",
      tag: WS_METHODS.agentAppsCancelAgent,
      scheduler: mutationScheduler,
      concurrency: mutation,
    }),
    startAgent: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agent-apps:start-agent",
      tag: WS_METHODS.agentAppsStartAgent,
      scheduler: mutationScheduler,
      concurrency: mutation,
    }),
    agentStatus: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agent-apps:agent-status",
      tag: WS_METHODS.agentAppsAgentStatus,
    }),
    /** Version 4: the app's own stored records. */
    listRecords: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agent-apps:list-records",
      tag: WS_METHODS.agentAppsListRecords,
    }),
    saveRecord: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agent-apps:save-record",
      tag: WS_METHODS.agentAppsSaveRecord,
      scheduler: mutationScheduler,
      concurrency: mutation,
    }),
    deleteRecord: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agent-apps:delete-record",
      tag: WS_METHODS.agentAppsDeleteRecord,
      scheduler: mutationScheduler,
      concurrency: mutation,
    }),
    dataInfo: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agent-apps:data-info",
      tag: WS_METHODS.agentAppsDataInfo,
    }),
    clearData: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agent-apps:clear-data",
      tag: WS_METHODS.agentAppsClearData,
      scheduler: mutationScheduler,
      concurrency: mutation,
    }),
    /** Version 5: the app's archive of imported conversations. */
    archiveQuery: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agent-apps:archive-query",
      tag: WS_METHODS.agentAppsArchiveQuery,
    }),
    archiveCommand: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agent-apps:archive-command",
      tag: WS_METHODS.agentAppsArchiveCommand,
      scheduler: archiveScheduler,
      concurrency: { mode: "serial", key: archiveCommandKey },
    }),
  } as const;
}
