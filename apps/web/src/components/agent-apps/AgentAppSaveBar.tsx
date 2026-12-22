import { useAtomValue } from "@effect/atom-react";
import { AGENT_APP_DOCUMENT_MAX_CHARS, type AgentAppId } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT, useMessages, Var } from "gt-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { AppWindowIcon, BotIcon, TriangleAlertIcon } from "lucide-react";
import { use, useState } from "react";

import { agentAppsListedAtom, agentAppsAtom, agentAppsEnvironment } from "../../state/agentApps";
import { useProjects, useThreadShell } from "../../state/entities";
import { serverEnvironment } from "../../state/server";
import { agentAppPermissionText } from "@t3tools/shared/agentAppPermissionsCopy";
import { resolveAgentAppSaveTarget } from "@t3tools/shared/agentUi";
import { AGENT_UI_ARCHIVE_VERSION, agentAppModelNames } from "@t3tools/shared/agentUiTools";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { useAtomCommand } from "../../state/use-atom-command";
import { AgentUiChatHostContext, type AgentAppSaveSlotProps } from "../agent-ui/context";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";
import {
  AgentAppCredentialList,
  AgentAppHostList,
  AgentAppPermissionList,
} from "./AgentAppPermissions";
import { agentAppApprovalChanges, agentAppErrorText } from "./agentApps.logic";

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
  const thread = useThreadShell(
    environmentId === null || threadId === null ? null : scopeThreadRef(environmentId, threadId),
  );
  if (environmentId === null) return null;
  const { app: existing } = resolveAgentAppSaveTarget(
    apps.filter((entry) => entry.environmentId === environmentId).map((entry) => entry.app),
    block,
    threadId,
    thread?.editedAppId ?? null,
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

/** What an update would newly allow, or else how its approvals differ. */
function ApprovalChanges({
  changes,
}: {
  readonly changes: ReturnType<typeof agentAppApprovalChanges>;
}) {
  const m = useMessages();
  const added = changes.addedPermissions.map(
    (permission) => agentAppPermissionText(permission, m).title,
  );
  const notices = [
    added.length > 0 ? (
      <T key="permissions">
        This version newly asks for permission: <Var>{added.join(", ")}</Var>. Updating allows it.
      </T>
    ) : null,
    changes.agentsAdded ? (
      <T key="agents">This version newly asks to start AI agents. Updating allows it.</T>
    ) : null,
    changes.addedHosts.length > 0 ? (
      <T key="hosts">
        This version adds hosts: <Var>{changes.addedHosts.join(", ")}</Var>. Updating allows
        requests to them.
      </T>
    ) : null,
  ].filter((notice) => notice !== null);
  if (notices.length === 0 && changes.removedHosts.length > 0) {
    notices.push(
      <T key="removed">
        This version no longer contacts <Var>{changes.removedHosts.join(", ")}</Var>.
      </T>,
    );
  } else if (notices.length === 0 && changes.credentialsChanged) {
    notices.push(<T key="credentials">This version asks for different credentials.</T>);
  }
  return notices.map((notice) => (
    <p key={notice.key} className="flex items-start gap-1.5 text-warning-foreground text-xs">
      <TriangleAlertIcon aria-hidden className="mt-0.5 size-3.5 shrink-0" />
      <span>{notice}</span>
    </p>
  ));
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
  const listed = useAtomValue(agentAppsListedAtom(environmentId));
  const projects = useProjects();

  if (dismissed || environmentId === null) return null;

  const neededVersion =
    block.permissions.length > 0 ? AGENT_UI_ARCHIVE_VERSION : block.agents ? 3 : 1;
  const unavailable =
    config === null
      ? gt`Connect to this environment to save the app.`
      : (config.environment.capabilities.agentAppsVersion ?? 0) < neededVersion
        ? gt`Update T3 Code on this environment to save apps.`
        : !canSave
          ? gt`Your session on this environment cannot save apps.`
          : block.document.length > AGENT_APP_DOCUMENT_MAX_CHARS
            ? gt`This app is too large to save. Ask the agent for a smaller version.`
            : null;
  const environmentApps = apps
    .filter((entry) => entry.environmentId === environmentId)
    .map((entry) => entry.app);
  const { app: existing, status } = resolveAgentAppSaveTarget(
    environmentApps,
    block,
    threadId,
    savedId ?? threadShell?.editedAppId ?? null,
  );
  const targetIssue = !listed
    ? gt`The saved apps list is unavailable.`
    : status === "missing"
      ? gt`This app was deleted.`
      : status === "ambiguous"
        ? gt`Several saved apps have this name. Open the app you want to update and choose Edit in chat.`
        : null;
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
        permissions: [...block.permissions],
        credentials: block.credentials.map(({ name, label }) => ({ name, label })),
        ...(existing || threadId === null ? {} : { sourceThreadId: threadId }),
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
      className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-border/70 px-3.5 py-3 text-sm"
      data-agent-app-save-bar=""
    >
      <div className="min-w-0 flex-1 basis-44">
        <span className="font-medium">
          {existing ? (
            savedNow ? (
              <T>
                Saved as <Var>{existing.name}</Var>
              </T>
            ) : (
              <T>
                Update <Var>{existing.name}</Var> with this version?
              </T>
            )
          ) : (
            (targetIssue ?? (
              <T>
                Save <Var>{block.name}</Var> as an app?
              </T>
            ))
          )}
        </span>
      </div>
      {block.hosts.length > 0 ? (
        <div className="order-last w-full">
          <AgentAppHostList hosts={block.hosts} />
        </div>
      ) : null}
      {block.agents ? (
        <p className="order-last flex w-full items-start gap-1.5 rounded-md border border-warning/40 px-2 py-1.5 text-xs">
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
      {block.permissions.length > 0 ? (
        <div className="order-last w-full">
          <AgentAppPermissionList
            permissions={block.permissions}
            added={changes && !savedNow ? changes.addedPermissions : []}
            models={agentAppModelNames(block.document, existing?.agentModel)}
          />
        </div>
      ) : null}
      {block.credentials.length > 0 ? (
        <AgentAppCredentialList credentials={block.credentials} />
      ) : null}
      {changes && !savedNow ? <ApprovalChanges changes={changes} /> : null}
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
                disabled={busy || unavailable !== null || targetIssue !== null}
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
            disabled={busy || unavailable !== null || targetIssue !== null}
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
