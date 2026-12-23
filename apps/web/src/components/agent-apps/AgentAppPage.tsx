import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { resolveAssetUrl } from "@t3tools/client-runtime/state/assets";
import { runAtomCommand, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  ThreadId,
  type AgentAppJob,
  type AgentAppId,
  type EnvironmentId,
} from "@t3tools/contracts";
import {
  AGENT_UI_ARCHIVE_VERSION,
  AGENT_UI_IDLE_AGENT_STATUS,
  AGENT_UI_RECORDS_VERSION,
  agentAppInitialState,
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
import { AGENT_MAP_TILE_HOST } from "@t3tools/shared/agentUiMap";
import { Link, useNavigate } from "@tanstack/react-router";
import { msg, T, useGT, Var } from "gt-react";
import {
  BotIcon,
  CheckCircle2Icon,
  CircleXIcon,
  ClockIcon,
  MessageSquareIcon,
  MessageSquarePlusIcon,
  SettingsIcon,
} from "lucide-react";
import { useContext, useState } from "react";

import { useNowSecond } from "../../hooks/useNowSecond";
import { useAtomCommand } from "../../state/use-atom-command";
import { isElectron } from "~/env";
import { useOpenInSystemBrowser } from "../../browser/useOpenInSystemBrowser";
import { m as resolveMessage } from "../../betterT3/messages";
import { agentAppsAtom, agentAppsEnvironment, agentAppsListedAtom } from "../../state/agentApps";
import { buildThreadRouteParams } from "../../threadRoutes";
import { useEnvironments } from "../../state/environments";
import { serverEnvironment } from "../../state/server";
import { readPreparedConnection } from "../../state/session";
import { workspaceAreaProps } from "../../lib/workspaceFocus";
import { AgentUiView } from "../agent-ui/AgentUiView";
import { agentUiStateStore, type AgentUiFileReader, type AgentUiTools } from "../agent-ui/context";
import { Alert, AlertAction, AlertDescription } from "../ui/alert";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { RefreshIcon } from "../ui/refresh-icon";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { SidebarInset } from "../ui/sidebar";
import {
  WorkspaceBreadcrumb,
  WorkspaceBreadcrumbItem,
  WorkspaceBreadcrumbSeparator,
} from "../WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { agentAppErrorTag, agentAppErrorText, agentAppStartErrorCode } from "./agentApps.logic";
import { AgentAppAgentPicker } from "./AgentAppAgentPicker";
import { AgentAppManageDialog } from "./AgentAppManageDialog";
import { downloadAgentAppFile, sendAgentAppFile, uploadAgentAppFile } from "./agentAppUpload";
import { useAgentAppManifest, useEditAgentAppInChat } from "./useAgentApp";

interface ToolError {
  readonly text: string;
  /** A fix in Manage: set a credential, allow agents, or choose their project. */
  readonly fix: "credential" | "agents" | "project" | "permission" | null;
}

function toolErrorFix(error: unknown): ToolError["fix"] {
  const tag = agentAppErrorTag(error);
  if (tag === "AgentAppCredentialMissingError") return "credential";
  if (tag === "AgentArchiveError" && (error as { code?: unknown }).code === "permission") {
    return "permission";
  }
  const code = agentAppStartErrorCode(error);
  return code === "project-required" ? "project" : code === "agents-not-allowed" ? "agents" : null;
}

function AppNotice({ children }: { readonly children: React.ReactNode }) {
  return <p className="py-10 text-center text-muted-foreground text-sm">{children}</p>;
}

function JobRow({
  job,
  environmentId,
  appId,
  tools,
}: {
  job: AgentAppJob;
  environmentId: EnvironmentId;
  appId: AgentAppId;
  tools: {
    agent_status: (
      args: Record<string, unknown>,
    ) => Promise<ReturnType<typeof agentUiAgentStatusResult> | typeof AGENT_UI_IDLE_AGENT_STATUS>;
  };
}) {
  const gt = useGT();
  const running = job.status === "running";
  const now = useNowSecond(running);
  const cancel = useAtomCommand(agentAppsEnvironment.cancelAgent);
  const canCancel = useAtomValue(agentAppsEnvironment.cancelAgent.permissionAtom(environmentId));
  const [answer, setAnswer] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const toggle = async () => {
    if (answer !== null) {
      setAnswer(null);
      return;
    }
    setLoading(true);
    try {
      const result = await tools.agent_status({ threadId: job.threadId });
      setAnswer(result.text || ("error" in result && result.error) || gt`No result available.`);
    } catch {
      // The app reports tool failures above its content.
    }
    setLoading(false);
  };
  return (
    <div className="flex flex-col gap-2">
      <div className="flex min-w-0 items-center gap-2 text-xs">
        {running ? (
          <ClockIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
        ) : job.status === "completed" ? (
          <CheckCircle2Icon aria-hidden className="size-3.5 shrink-0 text-success" />
        ) : (
          <CircleXIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
        )}
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate font-medium">{job.title ?? gt`Saved result`}</span>
          <span className="truncate text-muted-foreground tabular-nums">
            {new Date(job.startedAt).toLocaleString(undefined, {
              dateStyle: "short",
              timeStyle: "short",
            })}
          </span>
        </span>
        {running ? (
          <>
            <span className="shrink-0 text-muted-foreground tabular-nums">
              {gt`Running`} ·{" "}
              {gt`${{ seconds: Math.max(0, Math.floor((now - job.startedAt) / 1000)) }}s`}
            </span>
            {canCancel ? (
              <Button
                size="xs"
                variant="outline"
                onClick={() =>
                  void cancel({ environmentId, input: { id: appId, threadId: job.threadId } })
                }
              >{gt`Cancel`}</Button>
            ) : null}
          </>
        ) : job.status === "cancelled" ? (
          <span role="status">{gt`Cancelled`}</span>
        ) : job.status === "failed" ? (
          <span role="status">{gt`Failed`}</span>
        ) : (
          <Button
            size="xs"
            variant="ghost"
            aria-expanded={answer !== null}
            disabled={loading}
            onClick={() => void toggle()}
          >
            {answer !== null ? gt`Hide result` : gt`Show result`}
          </Button>
        )}
      </div>
      {job.error ? (
        <p role="alert" className="text-xs text-destructive-foreground">
          {job.error}
        </p>
      ) : null}
      {answer !== null ? (
        <pre className="max-h-72 overflow-auto rounded-md bg-muted p-3 text-xs whitespace-pre-wrap wrap-anywhere">
          {answer}
        </pre>
      ) : null}
    </div>
  );
}

/** Opens what the app's agents are doing and their saved results, which stay out of the app itself. */
function AgentActivityButton({
  jobs,
  ...row
}: { readonly jobs: ReadonlyArray<AgentAppJob> } & Omit<
  React.ComponentProps<typeof JobRow>,
  "job"
>) {
  const gt = useGT();
  const running = jobs.filter((job) => job.status === "running").length;
  return (
    <Popover>
      <PopoverTrigger render={<Button type="button" size="xs" variant="ghost" />}>
        <BotIcon />
        <span className="max-md:sr-only">
          <T context="button, shows what an app's AI agents did">Agents</T>
        </span>
        {running ? (
          <Badge size="sm" variant="secondary">
            <span aria-hidden>{running}</span>
            <span className="sr-only">{gt`Running: ${{ count: running }}`}</span>
          </Badge>
        ) : null}
      </PopoverTrigger>
      <PopoverPopup align="end" width="lg" padding="compact" aria-label={gt`Agent activity`}>
        {jobs.length ? (
          <ul className="flex flex-col divide-y divide-border">
            {jobs.map((job) => (
              <li key={job.threadId} className="py-2">
                <JobRow job={job} {...row} />
              </li>
            ))}
          </ul>
        ) : (
          <p className="py-2 text-muted-foreground text-sm">
            <T>This app has not started any agents yet.</T>
          </p>
        )}
      </PopoverPopup>
    </Popover>
  );
}

export function AgentAppPage({
  environmentId,
  appId,
  manage,
}: {
  readonly environmentId: EnvironmentId;
  readonly appId: AgentAppId;
  readonly manage: boolean;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const registry = useContext(RegistryContext);
  const editInChat = useEditAgentAppInChat();
  const { environments } = useEnvironments();
  const config = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const apps = useAtomValue(agentAppsAtom);
  const summary =
    apps.find((entry) => entry.environmentId === environmentId && entry.app.id === appId)?.app ??
    null;
  const listedEnvironments = new Set(apps.map((entry) => entry.environmentId)).size;
  const environmentLabel =
    environments.find((environment) => environment.environmentId === environmentId)?.label ?? null;
  const { manifest, loadError } = useAgentAppManifest(environmentId, appId, summary?.updatedAt);
  const [toolError, setToolError] = useState<ToolError | null>(null);
  const [archiveError, setArchiveError] = useState<ToolError | null>(null);
  const [generation, setGeneration] = useState(0);
  const [deleted, setDeleted] = useState(false);
  const stateKey = `app:${environmentId}:${appId}`;
  const [{ tools, media, readFile, refreshArchive }] = useState(() => {
    const fail = (error: unknown): never => {
      const text = agentAppErrorText(error);
      setToolError({ text, fix: toolErrorFix(error) });
      throw new Error(text);
    };
    const ask = async <W, A, E>(
      command: Parameters<typeof runAtomCommand<W, A, E>>[1],
      input: W,
    ): Promise<A> => {
      const result = await runAtomCommand(registry, command, input, { reportFailure: false });
      if (result._tag === "Failure") throw squashAtomCommandFailure(result);
      return result.value;
    };
    const run: typeof ask = (command, input) => ask(command, input).catch(fail);
    const status = agentAppStatusReader((id) =>
      run(agentAppsEnvironment.agentStatus, {
        environmentId,
        input: { id: appId, threadId: ThreadId.make(id) },
      }),
    );
    const unreadableError = () =>
      new Error(resolveMessage(msg("This app sent a request T3 Code cannot read.")));
    const unreadable = () => fail(unreadableError());
    const version = () =>
      registry.get(serverEnvironment.configValueAtom(environmentId))?.environment.capabilities
        .agentAppsVersion ?? 0;
    const archive = createAgentUiArchiveTools({
      appId,
      now: Date.now,
      unreadable: () => {
        throw unreadableError();
      },
      assertSupported: () => {
        if (version() >= AGENT_UI_ARCHIVE_VERSION) return;
        throw new Error(
          resolveMessage(msg("Update T3 Code on this environment to keep chat archives.")),
        );
      },
      query: (input) => ask(agentAppsEnvironment.archiveQuery, { environmentId, input }),
      command: (input) => ask(agentAppsEnvironment.archiveCommand, { environmentId, input }),
      errorText: agentAppErrorText,
      onFailure: (error) =>
        setArchiveError((shown) => {
          if (error === null) return null;
          const text = agentAppErrorText(error);
          return shown?.text === text ? shown : { text, fix: toolErrorFix(error) };
        }),
    });
    const tools = {
      archive: archive.tools.archive,
      archive_do: async (args: Record<string, unknown>) => {
        setToolError(null);
        return await archive.tools.archive_do(args).catch(fail);
      },
      ...createAgentUiRecordTools({
        appId,
        unreadable,
        assertSupported: () => {
          if (version() >= AGENT_UI_RECORDS_VERSION) return;
          fail(
            new Error(resolveMessage(msg("Update T3 Code on this environment to store app data."))),
          );
        },
        list: (input) => run(agentAppsEnvironment.listRecords, { environmentId, input }),
        save: (input) => run(agentAppsEnvironment.saveRecord, { environmentId, input }),
        remove: (input) => run(agentAppsEnvironment.deleteRecord, { environmentId, input }),
      }),
      http: async (args) => {
        const input = agentUiRequestInput(appId, args);
        if (input === null) return unreadable();
        return agentUiHttpResult(await run(agentAppsEnvironment.request, { environmentId, input }));
      },
      files: async () =>
        (await run(agentAppsEnvironment.listFiles, { environmentId, input: { id: appId } })).files,
      file_text: async (args) => {
        const input = agentUiFileTextInput(appId, args);
        if (input === null) return unreadable();
        return agentUiFileTextResult(
          await run(agentAppsEnvironment.readFileText, { environmentId, input }),
          args,
        );
      },
      agent_start: async (args) => {
        if (version() < 3) {
          return fail(
            new Error(
              resolveMessage(msg("Update T3 Code on this environment to run background jobs.")),
            ),
          );
        }
        const input = agentUiAgentStartInput(appId, args);
        if (input === null) return unreadable();
        return await run(agentAppsEnvironment.startAgent, { environmentId, input });
      },
      agent_status: async (args) => {
        const threadId = agentUiAgentStatusThreadId(args);
        if (threadId === null) return AGENT_UI_IDLE_AGENT_STATUS;
        return agentUiAgentStatusResult(await status(threadId));
      },
    } satisfies AgentUiTools;
    const media = createArchiveMediaLinks({
      now: Date.now,
      read: async (mediaId, variant) => {
        const result = await ask(agentAppsEnvironment.archiveQuery, {
          environmentId,
          input: { id: appId, query: { view: "media-url", mediaId, variant } },
        });
        const connection = readPreparedConnection(environmentId);
        const url =
          result.view === "media-url" && connection
            ? resolveAssetUrl(connection.httpBaseUrl, result.relativeUrl)
            : null;
        if (result.view !== "media-url" || url === null) throw new Error(mediaId);
        return { url, mimeType: result.mimeType, kind: result.kind, expiresAt: result.expiresAt };
      },
    });
    const readFile: AgentUiFileReader = async (name, signal, maxBytes) => {
      const link = await ask(agentAppsEnvironment.prepareDownload, {
        environmentId,
        input: { id: appId, name },
      });
      const connection = readPreparedConnection(environmentId);
      const url = connection && resolveAssetUrl(connection.httpBaseUrl, link.relativeUrl);
      if (!url) throw unreadableError();
      const response = await fetch(url, { signal, redirect: "error", credentials: "omit" });
      if (!response.ok || Number(response.headers.get("content-length")) > maxBytes) {
        await response.body?.cancel();
        throw unreadableError();
      }
      return response.blob();
    };
    return { tools, media, readFile, refreshArchive: archive.refresh };
  });

  const reload = () => {
    refreshArchive();
    setToolError(null);
    setArchiveError(null);
    setGeneration((value) => value + 1);
  };

  const setManage = (open: boolean) =>
    void navigate({
      to: "/apps/$environmentId/$appId",
      params: { environmentId, appId },
      search: open ? { manage: true } : {},
      replace: true,
    });

  const supported = config?.environment.capabilities.agentAppsVersion !== undefined;
  const listed = useAtomValue(agentAppsListedAtom(environmentId));
  const openInSystemBrowser = useOpenInSystemBrowser(environmentId);
  const body =
    config === null ? (
      <AppNotice>
        <T>This environment is not connected. Connect to it to open this app.</T>
      </AppNotice>
    ) : !supported ? (
      <AppNotice>
        <T>Update T3 Code on this environment to open saved apps.</T>
      </AppNotice>
    ) : summary === null ? (
      deleted || listed ? (
        <AppNotice>
          <T>This app was deleted.</T>
        </AppNotice>
      ) : null
    ) : loadError ? (
      <Alert variant="error">
        <AlertDescription>{loadError}</AlertDescription>
      </Alert>
    ) : manifest === null ? null : (
      <AgentUiView
        key={`${manifest.updatedAt}:${generation}`}
        document={manifest.document}
        streaming={false}
        allowStreetTiles={manifest.hosts.includes(AGENT_MAP_TILE_HOST)}
        initialState={agentAppInitialState(
          manifest.document,
          agentUiStateStore.read(stateKey),
          summary.jobs,
        )}
        onStateUpdate={(state) => agentUiStateStore.write(stateKey, state)}
        tools={tools}
        uploader={async (file, progress) => {
          const failure = progress
            ? await sendAgentAppFile({ environmentId, appId, file, ...progress })
            : (await uploadAgentAppFile(environmentId, appId, file))
              ? null
              : file.name;
          if (failure !== null) throw new Error(failure);
        }}
        readFile={readFile}
        downloader={(name) => downloadAgentAppFile(environmentId, appId, name)}
        media={media}
        onPress={refreshArchive}
        inertMarkdown={summary.permissions.includes("archive")}
        onContinue={(message) => void editInChat(environmentId, manifest, message)}
        onOpenUrl={(url) => void openInSystemBrowser(url).catch(() => undefined)}
      />
    );

  const shownError = toolError ?? archiveError;

  return (
    <SidebarInset
      {...workspaceAreaProps("apps", 1)}
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <div className="window-surface flex min-h-0 min-w-0 flex-1 flex-col bg-background">
        <WorkspacePageHeader
          electron={isElectron}
          className="window-surface relative border-border border-b bg-background"
        >
          <WorkspaceBreadcrumb ariaLabel={gt`App breadcrumb`}>
            <WorkspaceBreadcrumbItem>
              <button
                type="button"
                className="cursor-pointer hover:text-foreground [-webkit-app-region:no-drag]"
                onClick={() => void navigate({ to: "/apps" })}
              >
                <T context="page title, list of saved agent apps">Apps</T>
              </button>
            </WorkspaceBreadcrumbItem>
            <WorkspaceBreadcrumbSeparator />
            <WorkspaceBreadcrumbItem current>
              <h1 className="truncate">{summary?.name ?? manifest?.name ?? ""}</h1>
            </WorkspaceBreadcrumbItem>
          </WorkspaceBreadcrumb>
          <p className="hidden min-w-0 flex-1 truncate text-muted-foreground text-xs md:block">
            {summary?.description}
            {listedEnvironments > 1 && environmentLabel ? (
              <span className="ms-2">
                <T>
                  on <Var>{environmentLabel}</Var>
                </T>
              </span>
            ) : null}
          </p>
          <div className="min-w-0 flex-1 md:hidden" />
          <div
            className="flex items-center gap-1 [-webkit-app-region:no-drag]"
            data-workspace-titlebar-controls
          >
            {summary?.sourceThreadId ? (
              <SharedTooltipTrigger
                label={gt`Source chat`}
                render={
                  <Button
                    size="icon-xs"
                    variant="ghost-muted"
                    aria-label={gt`Source chat`}
                    render={
                      <Link
                        to="/$environmentId/$threadId"
                        params={buildThreadRouteParams(
                          scopeThreadRef(environmentId, summary.sourceThreadId),
                        )}
                      />
                    }
                  />
                }
              >
                <MessageSquareIcon />
              </SharedTooltipTrigger>
            ) : null}
            {summary ? (
              <AgentAppAgentPicker
                environmentId={environmentId}
                app={summary}
                manifest={manifest}
              />
            ) : null}
            <Button
              type="button"
              size="xs"
              variant="ghost"
              disabled={manifest === null}
              onClick={reload}
            >
              <RefreshIcon size="sm" refreshing={false} />
              <span className="max-md:sr-only">
                <T context="verb, runs an app's queries again">Reload</T>
              </span>
            </Button>
            {summary?.agents ? (
              <AgentActivityButton
                jobs={summary.jobs ?? []}
                environmentId={environmentId}
                appId={appId}
                tools={tools}
              />
            ) : null}
            <Button
              type="button"
              size="xs"
              variant="ghost"
              disabled={summary === null}
              onClick={() => setManage(true)}
            >
              <SettingsIcon />
              <span className="max-md:sr-only">
                <T context="verb, opens an app's settings">Manage</T>
              </span>
            </Button>
            <Button
              type="button"
              size="xs"
              variant="ghost"
              disabled={manifest === null}
              onClick={() => {
                if (manifest) void editInChat(environmentId, manifest);
              }}
            >
              <MessageSquarePlusIcon />
              <span className="max-md:sr-only">
                <T>Edit in chat</T>
              </span>
            </Button>
          </div>
        </WorkspacePageHeader>
        {shownError ? (
          <div className="px-5 pt-4 sm:px-6">
            <Alert variant="error" size="compact">
              <AlertDescription>{shownError.text}</AlertDescription>
              {shownError.fix ? (
                <AlertAction>
                  <Button type="button" size="xs" variant="outline" onClick={() => setManage(true)}>
                    {shownError.fix === "credential" ? (
                      <T>Add credentials</T>
                    ) : shownError.fix === "project" ? (
                      <T>Choose a project</T>
                    ) : shownError.fix === "permission" ? (
                      <T>Open permissions</T>
                    ) : (
                      <T>Allow agents</T>
                    )}
                  </Button>
                </AlertAction>
              ) : null}
            </Alert>
          </div>
        ) : null}
        <div className="scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto">
          <div className="flex min-h-full w-full flex-col gap-4 px-5 py-4 sm:px-6">{body}</div>
        </div>
      </div>
      {summary ? (
        <AgentAppManageDialog
          environmentId={environmentId}
          app={summary}
          manifest={manifest}
          open={manage}
          onOpenChange={setManage}
          onDataCleared={reload}
          onDeleted={() => {
            setDeleted(true);
            void navigate({ to: "/apps" });
          }}
        />
      ) : null}
    </SidebarInset>
  );
}
