import type { AgentAppCredentialSpec, AgentAppId } from "@t3tools/contracts";
import { AGENT_APP_FENCE_LANGUAGE, type AgentAppBlock } from "@t3tools/shared/agentUi";
import { msg } from "gt-react";

import { m, type MessageResolver } from "../../i18n/messages";

const foldName = (name: string) => name.trim().toLocaleLowerCase();

interface SavedAppIdentity {
  readonly id: AgentAppId;
  readonly name: string;
  readonly sourceThreadId?: string | undefined;
}

/**
 * The saved app a chat block updates: the one "Edit in chat" opened this thread for, or one
 * with the same name saved from this thread.
 */
export function findSameAgentApp<A extends SavedAppIdentity>(
  apps: ReadonlyArray<A>,
  block: Pick<AgentAppBlock, "name">,
  threadId: string | null,
  editedAppId: AgentAppId | null,
): A | null {
  if (editedAppId !== null) {
    const edited = apps.find((app) => app.id === editedAppId);
    if (edited) return edited;
  }
  if (threadId === null) return null;
  return (
    apps.find(
      (app) => app.sourceThreadId === threadId && foldName(app.name) === foldName(block.name),
    ) ?? null
  );
}

/** What an update would change in the app's approvals: hosts, keys, and starting agents. */
export function agentAppApprovalChanges(
  saved: {
    readonly hosts: ReadonlyArray<string>;
    readonly credentials: ReadonlyArray<AgentAppCredentialSpec>;
    readonly agents?: boolean | undefined;
  },
  block: Pick<AgentAppBlock, "hosts" | "credentials" | "agents">,
) {
  const savedHosts = new Set(saved.hosts);
  const nextHosts = new Set(block.hosts);
  const savedNames = saved.credentials.map((credential) => credential.name).toSorted();
  const nextNames = block.credentials.map((credential) => credential.name).toSorted();
  return {
    addedHosts: block.hosts.filter((host) => !savedHosts.has(host)),
    removedHosts: saved.hosts.filter((host) => !nextHosts.has(host)),
    credentialsChanged: savedNames.join("\n") !== nextNames.join("\n"),
    agentsAdded: block.agents && saved.agents !== true,
  };
}

/** The `openui-app` block the agent wrote, rebuilt from a saved app, for "Edit in chat". */
export function agentAppBlockText(app: AgentAppBlock): string {
  const lines = [`name: ${app.name}`];
  if (app.description) lines.push(`description: ${app.description}`);
  if (app.hosts.length > 0) lines.push(`hosts: ${app.hosts.join(", ")}`);
  if (app.credentials.length > 0) {
    lines.push(
      `credentials: ${app.credentials
        .map((credential) =>
          credential.label && credential.label !== credential.name
            ? `${credential.name} (${credential.label})`
            : credential.name,
        )
        .join(", ")}`,
    );
  }
  if (app.agents) lines.push("agents: yes");
  let fence = "```";
  while (app.document.includes(fence)) fence += "`";
  return `${fence}${AGENT_APP_FENCE_LANGUAGE}\n${lines.join("\n")}\n---\n${app.document.trimEnd()}\n${fence}`;
}

/** The composer text "Edit in chat" and `@ToAssistant` buttons start a thread with. */
export function agentAppChatPrompt(app: AgentAppBlock, request: string | null): string {
  const ask = request?.trim() || "Change this saved app:";
  // oxlint-disable-next-line t3code/no-untranslated-copy -- sent to the agent, which reads English
  return `${ask}\n\n${agentAppBlockText(app)}\n\nReply with the whole updated openui-app block and keep its name.`;
}

export type AgentAppErrorTag =
  | "AgentAppAgentStartError"
  | "AgentAppNotFoundError"
  | "AgentAppInvalidError"
  | "AgentAppHostNotAllowedError"
  | "AgentAppCredentialMissingError"
  | "AgentAppTooLargeError"
  | "AgentAppRequestFailedError";

function errorField(error: unknown, field: string): string {
  const value = (error as Record<string, unknown>)[field];
  return typeof value === "string" ? value : "";
}

export function agentAppErrorTag(error: unknown): AgentAppErrorTag | null {
  if (error === null || typeof error !== "object" || !("_tag" in error)) return null;
  const tag = String(error._tag);
  return tag.startsWith("AgentApp") ? (tag as AgentAppErrorTag) : null;
}

/** The `code` of an `AgentAppAgentStartError`, else null. */
export function agentAppStartErrorCode(error: unknown): string | null {
  return agentAppErrorTag(error) === "AgentAppAgentStartError" ? errorField(error, "code") : null;
}

/** Readable text for an `agentApps.*` failure. */
export function agentAppErrorText(error: unknown, resolve: MessageResolver = m): string {
  switch (agentAppErrorTag(error)) {
    case "AgentAppAgentStartError":
      switch (errorField(error, "code")) {
        case "agents-not-allowed":
          return resolve(msg("This app is not allowed to start agents. Allow it in Manage."));
        case "project-required":
          return resolve(msg("Choose a project for this app's agents to work in."));
        case "too-many-running":
          return resolve(
            msg(
              "This app already has as many agents running as it may. Try again when one finishes.",
            ),
          );
        case "hourly-limit":
          return resolve(
            msg("This app started as many agents as it may this hour. Try again later."),
          );
        default: {
          const reason = errorField(error, "reason");
          return resolve(msg`The agent could not start: ${{ reason }}`);
        }
      }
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
    case "AgentAppInvalidError":
    case "AgentAppTooLargeError":
      return errorField(error, "reason") || resolve(msg("The environment request failed."));
    default:
      return error instanceof Error && error.message
        ? error.message
        : resolve(msg("The environment request failed."));
  }
}

/** Apps by environment in first-seen order, favorites first, then by name. */
export function groupAgentAppsByEnvironment<
  E extends string,
  A extends { readonly name: string; readonly favorite?: boolean },
>(
  apps: ReadonlyArray<{ readonly environmentId: E; readonly app: A }>,
  labelOf: (environmentId: E) => string,
) {
  const groups = new Map<E, A[]>();
  for (const { environmentId, app } of apps) {
    const group = groups.get(environmentId);
    if (group) group.push(app);
    else groups.set(environmentId, [app]);
  }
  return [...groups].map(([environmentId, group]) => ({
    environmentId,
    label: labelOf(environmentId),
    apps: group.toSorted(
      (left, right) =>
        Number(!!right.favorite) - Number(!!left.favorite) || left.name.localeCompare(right.name),
    ),
  }));
}
