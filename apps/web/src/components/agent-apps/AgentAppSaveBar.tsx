import { useAtomValue } from "@effect/atom-react";
import { AGENT_APP_DOCUMENT_MAX_CHARS, type AgentAppId } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT, useMessages, Var } from "gt-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { AppWindowIcon, BotIcon, GlobeIcon, KeyRoundIcon, TriangleAlertIcon } from "lucide-react";
import { use, useState } from "react";

import { agentAppEditThreads, agentAppsAtom, agentAppsEnvironment } from "../../state/agentApps";
import { useProjects, useThreadShell } from "../../state/entities";
import { serverEnvironment } from "../../state/server";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { useAtomCommand } from "../../state/use-atom-command";
import { AgentUiChatHostContext, type AgentAppSaveSlotProps } from "../agent-ui/context";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";
import { agentAppApprovalChanges, agentAppErrorText, findSameAgentApp } from "./agentApps.logic";

const dismissedBlocks = new Set<string>();

/** Under a finished `openui-app` block: asks to save it, or to update the app it came from. */
export function AgentAppSaveBar(props: AgentAppSaveSlotProps) {
  return props.placement === "toolbar" ? (
    <AgentAppOpenAction {...props} />
  ) : (
    <AgentAppSaveFooter {...props} />
  );
}

/** "Open app" beside the block's buttons, once the block is saved as an app. */
function AgentAppOpenAction({ block }: AgentAppSaveSlotProps) {
  const navigate = useNavigate();
  const host = use(AgentUiChatHostContext);
  const environmentId = host?.environmentId ?? null;
  const threadId = host?.threadId ?? null;
  const apps = useAtomValue(agentAppsAtom);
  if (environmentId === null) return null;
  const existing = findSameAgentApp(
    apps.filter((entry) => entry.environmentId === environmentId).map((entry) => entry.app),
    block,
    threadId,
    agentAppEditThreads.read(threadId),
  );
  if (existing === null) return null;
  return (
    <Button
      type="button"
      variant="ghost-muted"
      size="xs"
      onClick={() =>
        void navigate({
          to: "/apps/$environmentId/$appId",
          params: { environmentId, appId: existing.id },
        })
      }
    >
      <AppWindowIcon />
      <T>Open app</T>
    </Button>
  );
}

function AgentAppSaveFooter({ block, messageId }: AgentAppSaveSlotProps) {
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const host = use(AgentUiChatHostContext);
  const environmentId = host?.environmentId ?? null;
  const threadId = host?.threadId ?? null;
  const dismissKey = `${environmentId}:${threadId}:${messageId}:${block.name}`;
  const [dismissed, setDismissed] = useState(() => dismissedBlocks.has(dismissKey));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedId, setSavedId] = useState<AgentAppId | null>(null);
  const savedNow = savedId !== null;
  const config = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const canSave = useAtomValue(agentAppsEnvironment.save.permissionAtom(environmentId));
  const apps = useAtomValue(agentAppsAtom);
  const save = useAtomCommand(agentAppsEnvironment.save, { reportFailure: false });
  const threadShell = useThreadShell(
    environmentId !== null && threadId !== null ? scopeThreadRef(environmentId, threadId) : null,
  );
  const projects = useProjects();

  if (dismissed || environmentId === null) return null;

  const supported = config?.environment.capabilities.agentAppsVersion !== undefined;
  const unavailable =
    config === null
      ? gt`Connect to this environment to save the app.`
      : !supported || (block.agents && (config.environment.capabilities.agentAppsVersion ?? 0) < 3)
        ? gt`Update T3 Code on this environment to save apps.`
        : !canSave
          ? gt`Your session on this environment cannot save apps.`
          : block.document.length > AGENT_APP_DOCUMENT_MAX_CHARS
            ? gt`This app is too large to save. Ask the agent for a smaller version.`
            : null;
  const environmentApps = apps
    .filter((entry) => entry.environmentId === environmentId)
    .map((entry) => entry.app);
  const existing = findSameAgentApp(
    environmentApps,
    block,
    threadId,
    savedId ?? agentAppEditThreads.read(threadId),
  );
  const changes = existing ? agentAppApprovalChanges(existing, block) : null;
  const agentProjectId = existing?.agentProjectId ?? threadShell?.projectId ?? null;
  const agentProject =
    projects.find(
      (project) => project.environmentId === environmentId && project.id === agentProjectId,
    ) ?? null;
  const missingCredentials = existing
    ? existing.credentialStatus.some((status) => !status.set)
    : false;

  const submit = async () => {
    setBusy(true);
    setError(null);
    const result = await save({
      environmentId,
      input: {
        ...(existing ? { id: existing.id } : {}),
        name: block.name,
        description: block.description,
        document: block.document,
        hosts: [...block.hosts],
        agents: block.agents,
        credentials: block.credentials.map(({ name, label }) => ({ name, label })),
        ...(threadId === null ? {} : { sourceThreadId: threadId }),
      },
    });
    setBusy(false);
    if (result._tag === "Failure") {
      setError(agentAppErrorText(squashAtomCommandFailure(result), m));
      return;
    }
    setSavedId(result.value.id);
    toastManager.add({
      type: "success",
      title: existing ? gt`Updated ${{ name: block.name }}` : gt`Saved ${{ name: block.name }}`,
    });
  };

  const open = (manage: boolean) => {
    if (!existing) return;
    void navigate({
      to: "/apps/$environmentId/$appId",
      params: { environmentId, appId: existing.id },
      search: manage ? { manage: true } : {},
    });
  };

  return (
    <section
      aria-label={gt`Save as app`}
      className="flex flex-col gap-2.5 rounded-lg border border-border px-3 py-2.5 text-sm"
      data-agent-app-save-bar=""
    >
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <span className="font-medium">
          {existing ? (
            savedNow ? (
              <T>
                Saved as <Var>{existing.name}</Var>
              </T>
            ) : (
              <T>
                <Var>{existing.name}</Var> is saved from this thread. Update it with this version?
              </T>
            )
          ) : (
            <T>
              Save <Var>{block.name}</Var> as an app?
            </T>
          )}
        </span>
      </div>
      <div className="flex flex-col gap-1">
        <span className="text-muted-foreground text-xs">
          {block.hosts.length > 0 ? (
            <T>It may send requests, with your credentials, only to:</T>
          ) : (
            <T>It cannot send requests to any website.</T>
          )}
        </span>
        {block.hosts.length > 0 ? (
          <ul className="flex flex-wrap gap-1.5" aria-label={gt`Allowed hosts`}>
            {block.hosts.map((hostName) => (
              <li
                key={hostName}
                className="flex items-center gap-1.5 rounded-md border border-border px-2 py-0.5 font-medium font-mono text-foreground text-sm"
              >
                <GlobeIcon aria-hidden className="size-3.5 text-muted-foreground" />
                {hostName}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      {block.agents ? (
        <p className="flex items-start gap-1.5 rounded-md border border-warning/40 px-2 py-1.5 font-medium text-sm">
          <BotIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-warning" />
          {agentProject ? (
            <T>
              May run background jobs with web search using the model from{" "}
              <Var>{agentProject.title}</Var>.
            </T>
          ) : (
            <T>May run background jobs with web search. Choose the project in Manage.</T>
          )}
        </p>
      ) : null}
      {block.credentials.length > 0 ? (
        <div className="flex flex-col gap-1">
          <span className="text-muted-foreground text-xs">
            <T>Credentials it asks for, stored on the environment:</T>
          </span>
          <ul className="flex flex-col gap-0.5">
            {block.credentials.map((credential) => (
              <li key={credential.name} className="flex items-center gap-1.5 text-sm">
                <KeyRoundIcon aria-hidden className="size-3.5 text-muted-foreground" />
                <span className="font-mono text-xs">{credential.name}</span>
                {credential.label !== credential.name ? (
                  <span className="text-muted-foreground">{credential.label}</span>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {changes &&
      !savedNow &&
      (changes.agentsAdded ||
        changes.addedHosts.length > 0 ||
        changes.removedHosts.length > 0 ||
        changes.credentialsChanged) ? (
        <p className="flex items-start gap-1.5 text-warning-foreground text-xs">
          <TriangleAlertIcon aria-hidden className="mt-0.5 size-3.5 shrink-0" />
          {changes.agentsAdded ? (
            <T>This version newly asks to start AI agents. Updating allows it.</T>
          ) : changes.addedHosts.length > 0 ? (
            <T>
              This version adds hosts: <Var>{changes.addedHosts.join(", ")}</Var>. Updating allows
              requests to them.
            </T>
          ) : changes.removedHosts.length > 0 ? (
            <T>
              This version no longer contacts <Var>{changes.removedHosts.join(", ")}</Var>.
            </T>
          ) : (
            <T>This version asks for different credentials.</T>
          )}
        </p>
      ) : null}
      {unavailable ? <p className="text-muted-foreground text-xs">{unavailable}</p> : null}
      {error ? (
        <p aria-live="polite" className="text-destructive-foreground text-xs">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        {existing ? (
          <>
            <Button type="button" size="xs" variant="outline" onClick={() => open(false)}>
              <T context="verb, opens a saved app">Open</T>
            </Button>
            {missingCredentials ? (
              <Button type="button" size="xs" variant="outline" onClick={() => open(true)}>
                <T>Add credentials</T>
              </Button>
            ) : null}
            {savedNow ? null : (
              <Button
                type="button"
                size="xs"
                disabled={busy || unavailable !== null}
                onClick={() => void submit()}
              >
                {busy ? gt`Updating…` : gt({ context: "verb, replaces a saved app" })`Update`}
              </Button>
            )}
          </>
        ) : (
          <Button
            type="button"
            size="xs"
            disabled={busy || unavailable !== null}
            onClick={() => void submit()}
          >
            {busy ? gt`Saving…` : gt({ context: "verb, saves an app" })`Save`}
          </Button>
        )}
        {savedNow ? null : (
          <Button
            type="button"
            size="xs"
            variant="ghost-muted"
            onClick={() => {
              dismissedBlocks.add(dismissKey);
              setDismissed(true);
            }}
          >
            <T>Not now</T>
          </Button>
        )}
      </div>
    </section>
  );
}
