// Mirrors the app parts of apps/web/src/components/agent-apps/agentApps.logic.ts; keep them in step.
// Tool mapping itself lives in @t3tools/shared/agentUiTools.
import type { createAgentAppsEnvironmentAtoms } from "@t3tools/client-runtime/state/agent-apps";
import type { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import {
  AGENT_APP_LARGE_FILE_MAX_BYTES,
  AGENT_APP_MAX_FILES,
  AGENT_APP_RPC_UPLOAD_MAX_BYTES,
  AGENT_APP_TOTAL_FILE_MAX_BYTES,
  ThreadId,
  type AgentAppCredentialSpec,
  type AgentAppId,
  type AgentAppPermission,
  type EnvironmentId,
} from "@t3tools/contracts";
import {
  AGENT_UI_ARCHIVE_VERSION,
  AGENT_UI_IDLE_AGENT_STATUS,
  agentAppStatusReader,
  agentUiAgentStartInput,
  agentUiAgentStatusResult,
  agentUiAgentStatusThreadId,
  agentUiFileTextInput,
  agentUiFileTextResult,
  agentUiHttpResult,
  agentUiRequestInput,
  createAgentUiArchiveTools,
  createAgentUiRecordTools,
  createArchiveMediaLinks,
} from "@t3tools/shared/agentUiTools";
import type { AgentAppBlock } from "@t3tools/shared/agentUi";
import { formatBytes } from "@t3tools/shared/formatBytes";
import { msg } from "gt-react-native";

import { m, type MessageResolver } from "../../i18n/messages";

type Call = <W, A, E>(command: AgentAppCommand<W, A, E>, input: W) => Promise<A>;
type AgentAppCommand<W, A, E> = Parameters<typeof runAtomCommand<W, A, E>>[1];

/**
 * The tools a saved app's document calls, mapped by the shared helpers onto `agentApps.*`.
 * `call` runs a command and rejects with its failure; `fail` reports a document mistake.
 */
export function createAgentAppTools(input: {
  readonly appId: AgentAppId;
  readonly environmentId: EnvironmentId;
  readonly commands: Pick<
    ReturnType<typeof createAgentAppsEnvironmentAtoms>,
    | "request"
    | "listFiles"
    | "readFileText"
    | "startAgent"
    | "agentStatus"
    | "listRecords"
    | "saveRecord"
    | "deleteRecord"
  >;
  readonly call: Call;
  readonly fail: (error: Error) => never;
  readonly supportsJobs?: () => boolean;
  readonly supportsRecords?: () => boolean;
  readonly resolve?: MessageResolver;
}) {
  const { appId, environmentId, commands, call, fail } = input;
  const resolve = input.resolve ?? m;
  const status = agentAppStatusReader((id) =>
    call(commands.agentStatus, {
      environmentId,
      input: { id: appId, threadId: ThreadId.make(id) },
    }),
  );
  const unreadable = () =>
    fail(new Error(resolve(msg("This app sent a request T3 Code cannot read."))));
  return {
    ...createAgentUiRecordTools({
      appId,
      unreadable,
      assertSupported: () => {
        if (input.supportsRecords?.() !== false) return;
        fail(new Error(resolve(msg("Update T3 Code on this environment to store app data."))));
      },
      list: (args) => call(commands.listRecords, { environmentId, input: args }),
      save: (args) => call(commands.saveRecord, { environmentId, input: args }),
      remove: (args) => call(commands.deleteRecord, { environmentId, input: args }),
    }),
    http: async (args: Record<string, unknown>) => {
      const request = agentUiRequestInput(appId, args);
      if (request === null) return unreadable();
      return agentUiHttpResult(await call(commands.request, { environmentId, input: request }));
    },
    files: async () =>
      (await call(commands.listFiles, { environmentId, input: { id: appId } })).files,
    file_text: async (args: Record<string, unknown>) => {
      const read = agentUiFileTextInput(appId, args);
      if (read === null) {
        return fail(new Error(resolve(msg("This app asked for a file without a name."))));
      }
      return agentUiFileTextResult(
        await call(commands.readFileText, { environmentId, input: read }),
        args,
      );
    },
    agent_start: async (args: Record<string, unknown>) => {
      if (input.supportsJobs && !input.supportsJobs()) {
        return fail(
          new Error(resolve(msg("Update T3 Code on this environment to run background jobs."))),
        );
      }
      const start = agentUiAgentStartInput(appId, args);
      if (start === null) {
        return fail(new Error(resolve(msg("This app tried to start an agent without a prompt."))));
      }
      const { threadId } = await call(commands.startAgent, { environmentId, input: start });
      return { threadId };
    },
    agent_status: async (args: Record<string, unknown>) => {
      const threadId = agentUiAgentStatusThreadId(args);
      if (threadId === null) return AGENT_UI_IDLE_AGENT_STATUS;
      return agentUiAgentStatusResult(await status(threadId));
    },
  };
}

/**
 * The archive of a saved app: its tools, its signed links, and `refresh`, after which every view is
 * asked again. `ask` runs a command and rejects with its failure; `fail` also shows that failure.
 */
export function createAgentAppArchive(input: {
  readonly appId: AgentAppId;
  readonly environmentId: EnvironmentId;
  readonly commands: Pick<
    ReturnType<typeof createAgentAppsEnvironmentAtoms>,
    "archiveQuery" | "archiveCommand"
  >;
  readonly version: () => number;
  readonly ask: Call;
  readonly fail: (error: unknown) => never;
  /** A view failed, or null once one was read again. */
  readonly onFailure: (error: unknown) => void;
  /** The absolute URL of a signed link, or null while the environment is not connected. */
  readonly resolveUrl: (relativeUrl: string) => string | null;
  readonly now?: () => number;
  readonly resolve?: MessageResolver;
}) {
  const { appId, environmentId, commands, ask } = input;
  const resolve = input.resolve ?? m;
  const now = input.now ?? Date.now;
  const { tools, refresh } = createAgentUiArchiveTools({
    appId,
    now,
    unreadable: () => {
      throw new Error(resolve(msg("This app sent a request T3 Code cannot read.")));
    },
    assertSupported: () => {
      if (input.version() >= AGENT_UI_ARCHIVE_VERSION) return;
      throw new Error(resolve(msg("Update T3 Code on this environment to keep chat archives.")));
    },
    query: (args) => ask(commands.archiveQuery, { environmentId, input: args }),
    command: (args) => ask(commands.archiveCommand, { environmentId, input: args }),
    errorText: (error) => agentAppErrorText(error, resolve),
    onFailure: input.onFailure,
  });
  const media = createArchiveMediaLinks({
    now,
    read: async (mediaId, variant) => {
      const result = await ask(commands.archiveQuery, {
        environmentId,
        input: { id: appId, query: { view: "media-url", mediaId, variant } },
      });
      const url = result.view === "media-url" ? input.resolveUrl(result.relativeUrl) : null;
      if (result.view !== "media-url" || url === null) throw new Error(mediaId);
      return { url, mimeType: result.mimeType, kind: result.kind, expiresAt: result.expiresAt };
    },
  });
  return {
    tools: {
      archive: tools.archive,
      archive_do: (args: Record<string, unknown>) => tools.archive_do(args).catch(input.fail),
    },
    media,
    refresh,
  };
}

const foldName = (name: string) => name.trim().toLocaleLowerCase();

interface SavedAppIdentity {
  readonly id: AgentAppId;
  readonly name: string;
  readonly sourceThreadId?: string | undefined;
}

/** The saved app a chat block updates: one with the same name saved from this thread. */
export function findSameAgentApp<A extends SavedAppIdentity>(
  apps: ReadonlyArray<A>,
  block: Pick<AgentAppBlock, "name">,
  threadId: string | null,
  savedAppId: AgentAppId | null,
): A | null {
  if (savedAppId !== null) {
    const saved = apps.find((app) => app.id === savedAppId);
    if (saved) return saved;
  }
  if (threadId === null) return null;
  return (
    apps.find(
      (app) => app.sourceThreadId === threadId && foldName(app.name) === foldName(block.name),
    ) ?? null
  );
}

/** What an update would change in the app's approvals: hosts, keys, agents and permissions. */
export function agentAppApprovalChanges(
  saved: {
    readonly hosts: ReadonlyArray<string>;
    readonly credentials: ReadonlyArray<AgentAppCredentialSpec>;
    readonly agents?: boolean | undefined;
    readonly permissions: ReadonlyArray<AgentAppPermission>;
  },
  block: Pick<AgentAppBlock, "hosts" | "credentials" | "agents" | "permissions">,
) {
  const savedHosts = new Set(saved.hosts);
  const nextHosts = new Set(block.hosts);
  const savedNames = saved.credentials.map((credential) => credential.name).sort();
  const nextNames = block.credentials.map((credential) => credential.name).sort();
  return {
    addedHosts: block.hosts.filter((host) => !savedHosts.has(host)),
    removedHosts: saved.hosts.filter((host) => !nextHosts.has(host)),
    credentialsChanged: savedNames.join("\n") !== nextNames.join("\n"),
    agentsAdded: block.agents && saved.agents !== true,
    addedPermissions: block.permissions.filter(
      (permission) => !saved.permissions.includes(permission),
    ),
  };
}

function agentStartErrorText(code: string, reason: string, resolve: MessageResolver): string {
  switch (code) {
    case "agents-not-allowed":
      return resolve(msg("This app may not start agents. Turn on agents in Manage."));
    case "project-required":
      return resolve(msg("Choose the project this app's agents work in, under Manage."));
    case "too-many-running":
      return resolve(msg("Too many of this app's agents are running. Wait for one to finish."));
    case "hourly-limit":
      return resolve(msg("This app started too many agents this hour. Try again later."));
    default:
      return reason
        ? resolve(msg`The agent could not start: ${{ reason }}`)
        : resolve(msg("The agent could not start."));
  }
}

/** Which Manage setting fixes a failure, so the error can link there. */
export function agentAppErrorFix(error: unknown): "credentials" | "agents" | "permissions" | null {
  const tag = agentAppErrorTag(error);
  if (tag === "AgentAppCredentialMissingError") return "credentials";
  if (tag === "AgentArchiveError") {
    return errorField(error, "code") === "permission" ? "permissions" : null;
  }
  if (tag !== "AgentAppAgentStartError") return null;
  const code = errorField(error, "code");
  return code === "agents-not-allowed" || code === "project-required" ? "agents" : null;
}

function errorField(error: unknown, field: string): string {
  const value = (error as Record<string, unknown>)[field];
  return typeof value === "string" ? value : "";
}

export function agentAppErrorTag(error: unknown): string | null {
  if (error === null || typeof error !== "object" || !("_tag" in error)) return null;
  const tag = String(error._tag);
  return tag.startsWith("AgentApp") || tag === "AgentArchiveError" ? tag : null;
}

/** Readable text for an `agentApps.*` failure. */
export function agentAppErrorText(error: unknown, resolve: MessageResolver = m): string {
  switch (agentAppErrorTag(error)) {
    case "AgentAppNotFoundError": {
      const file = errorField(error, "file");
      return file
        ? resolve(msg`The file ${{ file }} no longer exists.`)
        : resolve(msg("This app no longer exists."));
    }
    case "AgentAppHostNotAllowedError": {
      const host = errorField(error, "host");
      return resolve(
        msg`This app tried to contact ${{ host }}, which is not one of its allowed hosts. Ask the agent to update the app if it needs this host.`,
      );
    }
    case "AgentAppCredentialMissingError": {
      const credential = errorField(error, "credential");
      return (error as { declared?: unknown }).declared === true
        ? resolve(msg`The credential ${{ credential }} is not set yet.`)
        : resolve(
            msg`This app uses the credential ${{ credential }} without declaring it. Ask the agent to update the app.`,
          );
    }
    case "AgentAppRequestFailedError": {
      const reason = errorField(error, "reason");
      return resolve(msg`The request failed: ${{ reason }}`);
    }
    case "AgentAppAgentStartError":
      return agentStartErrorText(errorField(error, "code"), errorField(error, "reason"), resolve);
    case "AgentAppInvalidError":
    case "AgentAppTooLargeError":
    case "AgentArchiveError":
      return errorField(error, "reason") || resolve(msg("The environment request failed."));
    default:
      return error instanceof Error && error.message
        ? error.message
        : resolve(msg("The environment request failed."));
  }
}

/** The largest file one upload may carry: the RPC cap on version 1, the HTTP cap on version 2. */
export function agentAppUploadLimit(version: number): number {
  return version >= 2 ? AGENT_APP_LARGE_FILE_MAX_BYTES : AGENT_APP_RPC_UPLOAD_MAX_BYTES;
}

/** Why a file cannot be uploaded, checked before any bytes move; null when it fits. */
export function agentAppUploadRefusal(
  input: {
    readonly name: string;
    readonly sizeBytes: number;
    readonly version: number;
    /** The app's files now; a file of the same name is replaced. */
    readonly files: ReadonlyArray<{ readonly name: string; readonly sizeBytes: number }>;
  },
  resolve: MessageResolver = m,
): { readonly title: string; readonly detail?: string } | null {
  const { name } = input;
  const limit = agentAppUploadLimit(input.version);
  if (input.sizeBytes > limit) {
    return {
      title: resolve(msg`${{ name }} is too large`),
      detail: resolve(msg`Apps take files up to ${{ limit: formatBytes(limit) }}.`),
    };
  }
  const others = input.files.filter((file) => file.name !== name);
  if (others.length >= AGENT_APP_MAX_FILES) {
    return {
      title: resolve(msg`${{ name }} is too large`),
      detail: resolve(
        msg`This app already holds ${{ count: AGENT_APP_MAX_FILES }} files. Delete some first.`,
      ),
    };
  }
  const used = others.reduce((total, file) => total + file.sizeBytes, 0);
  if (used + input.sizeBytes > AGENT_APP_TOTAL_FILE_MAX_BYTES) {
    return {
      title: resolve(msg`${{ name }} is too large`),
      detail: resolve(
        msg`This app's files may take up to ${{ limit: formatBytes(AGENT_APP_TOTAL_FILE_MAX_BYTES) }} together. Delete some first.`,
      ),
    };
  }
  return null;
}

/** Readable text for the HTTP status a version 2 upload answered with; null on success. */
export function agentAppUploadStatusError(
  status: number,
  name: string,
  resolve: MessageResolver = m,
): string | null {
  if (status === 201 || status === 200) return null;
  if (status === 400) return resolve(msg`The environment did not accept ${{ name }}. Try again.`);
  if (status === 404) {
    return resolve(msg("The upload link expired or this app no longer exists. Try again."));
  }
  if (status === 413) return resolve(msg`${{ name }} does not fit within this app's file limits.`);
  return resolve(msg`Upload failed for '${{ name }}' (${{ status: String(status) }}).`);
}
