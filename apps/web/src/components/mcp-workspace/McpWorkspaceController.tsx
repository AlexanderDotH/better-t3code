import { settlePromise, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts";
import { useEnvironmentScope } from "~/state/session";
import type {
  EnvironmentId,
  McpRuntimeAction,
  McpRuntimeServer,
  McpRuntimeServerDetailsResult,
  McpRuntimeSnapshot,
  McpRuntimeContext,
  McpNativeServer,
  McpServerDefinition,
  ProviderDriverKind,
  ProviderInstanceId,
  RuntimeSessionId,
  ServerProvider,
  ThreadId,
} from "@t3tools/contracts";
import { useMessages } from "gt-react";
import type { RefObject } from "react";
import { createContext, useContext, useEffect, useRef, useState } from "react";

import { useSettingsCommand } from "../settings/useSettingsMutation";
import { ensureLocalApi } from "~/localApi";
import { agentSettingsEnvironment } from "~/state/agentSettings";
import { useEnvironmentQuery } from "~/state/query";
import { useServerConfigs } from "~/state/entities";
import { useAtomQueryRunner } from "~/state/use-atom-query-runner";
import { useInterfaceTranslator } from "~/hooks/useInterfaceTranslator";

import type { ChatComposerHandle } from "../chat/ChatComposer";
import { McpServersSettingsPanel } from "../settings/McpServersSettings";
import { SkillsSettingsPanel } from "../settings/SkillsSettings";
import { ExtensionStore } from "./ExtensionStore";
import { Alert, AlertDescription, AlertTitle } from "../ui/alert";
import { Button } from "../ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "../ui/empty";
import { UnplugIcon } from "lucide-react";
import {
  type McpRuntimeActionPending,
  McpRuntimeServerList,
  mcpRuntimeContextId,
  useMcpManagementRuntime,
} from "../mcp-management";
import { WorkspaceCardDrawerShell } from "../workspace-deck/WorkspaceCardDrawerShell";
import { McpServerRows } from "./McpServerRows";
import { McpWorkspaceCard } from "./McpWorkspaceCard";
import { McpWorkspacePanel, type McpWorkspaceSection } from "./McpWorkspacePanel";
import { McpWorkspacePeek } from "./McpWorkspacePeek";
import { deriveMcpWorkspaceProviderOptions, deriveMcpWorkspaceSummary } from "./mcpWorkspace.logic";

const MCP_DRAWER_STORAGE_KEY = "t3code:mcp-workspace-drawer-height:v1";

export interface McpWorkspaceCardControllerProps {
  readonly active: boolean;
  readonly authorizationAvailable: boolean;
  readonly configuredServers: readonly McpServerDefinition[];
  readonly environmentId: EnvironmentId;
  readonly expanded: boolean;
  readonly expansionBlocked: boolean;
  readonly projectCwd: string | null;
  readonly providerAccentColor?: string;
  readonly providerDisplayName: string;
  readonly providerDriver: ProviderDriverKind | null;
  readonly providerInstanceId: ProviderInstanceId | null;
  readonly providers: readonly ServerProvider[];
  readonly runtimeSessionId: RuntimeSessionId | null;
  readonly threadId: ThreadId | null;
  readonly workspaceSupported: boolean;
  readonly composerRef?: RefObject<ChatComposerHandle | null>;
  readonly drawerAvailableHeight?: number;
  readonly onExpandedChange: (expanded: boolean) => void;
}

interface McpRuntimeWorkspaceState {
  readonly snapshot: McpRuntimeSnapshot | null;
  readonly error: string | null;
  readonly pending: boolean;
  readonly contexts: readonly McpRuntimeContext[];
  readonly selectedContext: McpRuntimeContext | undefined;
  readonly selectedContextId: string | null;
  readonly selectedProvider: ServerProvider | null;
  readonly nativeServers: readonly McpNativeServer[];
  readonly selectContext: (contextId: string | null) => void;
  readonly selectProvider: (providerInstanceId: ProviderInstanceId) => void;
}

interface McpWorkspaceRuntimeProviderProps {
  readonly environmentId: EnvironmentId;
  readonly projectCwd: string | null;
  readonly providerInstanceId: ProviderInstanceId | null;
  readonly runtimeSessionId: RuntimeSessionId | null;
  readonly threadId: ThreadId | null;
  readonly workspaceSupported: boolean;
  readonly active: boolean;
  readonly expanded: boolean;
  readonly providers: readonly ServerProvider[];
  readonly children: React.ReactNode;
}

const EMPTY_RUNTIME: McpRuntimeWorkspaceState = {
  snapshot: null,
  error: null,
  pending: false,
  contexts: [],
  selectedContext: undefined,
  selectedContextId: null,
  selectedProvider: null,
  nativeServers: [],
  selectContext: () => {},
  selectProvider: () => {},
};
const McpWorkspaceRuntimeContext = createContext<McpRuntimeWorkspaceState>(EMPTY_RUNTIME);

export function McpWorkspaceRuntimeProvider(props: McpWorkspaceRuntimeProviderProps) {
  const settings = useServerConfigs().get(props.environmentId)?.settings;
  const enabledIds = new Set(
    deriveMcpWorkspaceProviderOptions(props.providers, settings).map((provider) => provider.id),
  );
  const providers = props.providers.filter((provider) => enabledIds.has(provider.instanceId));
  const [selectedProviderId, setSelectedProviderId] = useState<ProviderInstanceId | null>(
    props.providerInstanceId,
  );
  const [selectedContextId, setSelectedContextId] = useState<string | null>(null);
  const originKey = JSON.stringify([
    props.environmentId,
    props.projectCwd,
    props.providerInstanceId,
    props.runtimeSessionId,
    props.threadId,
  ]);
  const [previousOriginKey, setPreviousOriginKey] = useState(originKey);
  if (previousOriginKey !== originKey) {
    setPreviousOriginKey(originKey);
    setSelectedProviderId(props.providerInstanceId);
    setSelectedContextId(null);
  }
  const selectedProvider =
    providers.find((provider) => provider.instanceId === selectedProviderId) ??
    providers.find((provider) => provider.instanceId === props.providerInstanceId) ??
    providers[0] ??
    null;
  const providerInstanceId = selectedProvider?.instanceId ?? null;
  const selectedChatProvider = providerInstanceId === props.providerInstanceId;
  const enabled =
    props.workspaceSupported &&
    providerInstanceId !== null &&
    props.threadId !== null &&
    props.runtimeSessionId !== null;
  const inactiveRuntime = useEnvironmentQuery(
    enabled && !props.active && !props.expanded && selectedChatProvider
      ? agentSettingsEnvironment.mcp.runtimeProjection({
          environmentId: props.environmentId,
          input: {
            providerInstanceId,
            runtimeSessionId: props.runtimeSessionId,
            threadId: props.threadId,
          },
        })
      : null,
  );
  const managementRuntime = useMcpManagementRuntime({
    enabled: props.active || props.expanded,
    environmentId: props.environmentId,
    providerInstanceId,
    workspaceVersion: props.workspaceSupported ? 1 : undefined,
    selectedContextId,
    ...(selectedChatProvider && props.threadId
      ? { preferredThreadId: String(props.threadId) }
      : {}),
    ...(selectedChatProvider && props.runtimeSessionId
      ? { preferredRuntimeSessionId: String(props.runtimeSessionId) }
      : {}),
    requirePreferredExact: selectedChatProvider && selectedContextId === null,
  });
  // One read of the providers' own config files per environment and project; names and transports only.
  const nativeQuery = (scope: "global" | "project") =>
    props.workspaceSupported && (scope === "global" || props.projectCwd !== null)
      ? agentSettingsEnvironment.mcp.providerStatusQuery({
          environmentId: props.environmentId,
          input: {
            includeNative: true,
            scope,
            ...(scope === "project" && props.projectCwd ? { projectCwd: props.projectCwd } : {}),
          },
        })
      : null;
  const globalNative = useEnvironmentQuery(nativeQuery("global"));
  const projectNative = useEnvironmentQuery(nativeQuery("project"));
  const nativeServers = [globalNative.data, projectNative.data].flatMap(
    (result) =>
      result?.providers.find((provider) => provider.instanceId === providerInstanceId)
        ?.nativeServers ?? [],
  );
  const visible = props.active || props.expanded;
  const state: McpRuntimeWorkspaceState = {
    snapshot: visible ? managementRuntime.snapshot : inactiveRuntime.data,
    error: visible
      ? (managementRuntime.runtimeError ?? managementRuntime.contextError)
      : inactiveRuntime.error,
    pending: visible ? managementRuntime.isLoading : inactiveRuntime.isPending,
    contexts: managementRuntime.contexts,
    selectedContext: managementRuntime.selectedContext,
    selectedContextId,
    selectedProvider,
    nativeServers,
    selectContext: setSelectedContextId,
    selectProvider: (nextProviderInstanceId) => {
      setSelectedProviderId(nextProviderInstanceId);
      setSelectedContextId(null);
    },
  };
  return (
    <McpWorkspaceRuntimeContext.Provider value={state}>
      {props.children}
    </McpWorkspaceRuntimeContext.Provider>
  );
}

interface RuntimePanelProps {
  readonly authorizationAvailable: boolean;
  readonly readOnly: boolean;
  readonly environmentId: EnvironmentId;
  readonly providerDisplayName: string;
  readonly providerInstanceId: ProviderInstanceId;
  readonly projectCwd: string | null;
  readonly runtimeSessionId: RuntimeSessionId;
  readonly runtime: McpRuntimeWorkspaceState;
  readonly threadId: ThreadId;
  readonly onManageServers: () => void;
}

function McpExactRuntimePanel(props: RuntimePanelProps) {
  const translate = useInterfaceTranslator().message;
  const runRuntimeDetailsQuery = useAtomQueryRunner(
    agentSettingsEnvironment.mcp.runtimeServerDetailsQuery,
    { reportFailure: false },
  );
  const selector = {
    providerInstanceId: props.providerInstanceId,
    runtimeSessionId: props.runtimeSessionId,
    threadId: props.threadId,
  };
  const requestGeneration = useRef(0);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Invalidate runtime requests when this exact keyed session panel unmounts.
  useEffect(
    () => () => {
      requestGeneration.current += 1;
    },
    [],
  );
  const [detailsByProviderKey, setDetailsByProviderKey] = useState<
    Readonly<Record<string, McpRuntimeServerDetailsResult | undefined>>
  >({});
  const [detailsLoadingKeys, setDetailsLoadingKeys] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [detailsErrorByProviderKey, setDetailsErrorByProviderKey] = useState<
    Readonly<Record<string, string | undefined>>
  >({});
  const [actionErrorByProviderKey, setActionErrorByProviderKey] = useState<
    Readonly<Record<string, string | undefined>>
  >({});
  const [pendingAction, setPendingAction] = useState<McpRuntimeActionPending | null>(null);

  const loadDetails = async (server: McpRuntimeServer, expanded: boolean) => {
    if (!expanded || detailsByProviderKey[server.providerKey]) return;
    if (detailsLoadingKeys.has(server.providerKey)) return;
    const generation = requestGeneration.current;
    setDetailsLoadingKeys((current) => new Set(current).add(server.providerKey));
    setDetailsErrorByProviderKey((current) => ({
      ...current,
      [server.providerKey]: undefined,
    }));
    const response = await settlePromise(() =>
      runRuntimeDetailsQuery({
        environmentId: props.environmentId,
        input: { ...selector, providerKey: server.providerKey },
      }),
    );
    if (requestGeneration.current !== generation) return;
    const result = response._tag === "Failure" ? response : response.value;
    if (result._tag === "Failure") {
      const error = squashAtomCommandFailure(result);
      setDetailsErrorByProviderKey((current) => ({
        ...current,
        [server.providerKey]: error instanceof Error ? error.message : "MCP inventory unavailable.",
      }));
    } else
      setDetailsByProviderKey((current) => ({ ...current, [server.providerKey]: result.value }));
    setDetailsLoadingKeys((current) => {
      const next = new Set(current);
      next.delete(server.providerKey);
      return next;
    });
  };

  const runRuntimeAction = useSettingsCommand(agentSettingsEnvironment.mcp.runtimeAction);
  const performAction = async (server: McpRuntimeServer, action: McpRuntimeAction) => {
    if (props.readOnly) {
      setActionErrorByProviderKey((current) => ({
        ...current,
        [server.providerKey]: "Runtime actions require operate access.",
      }));
      return;
    }
    if (action === "authorize" && !props.authorizationAvailable) {
      setActionErrorByProviderKey((current) => ({
        ...current,
        [server.providerKey]: "Complete authorization on the environment host.",
      }));
      return;
    }
    const generation = requestGeneration.current;
    const nextPendingAction = { serverKey: server.providerKey, action };
    setPendingAction(nextPendingAction);
    setActionErrorByProviderKey((current) => ({
      ...current,
      [server.providerKey]: undefined,
    }));
    const outcome = await settlePromise(async () => {
      const result = await runRuntimeAction({
        environmentId: props.environmentId,
        input: { ...selector, providerKey: server.providerKey, action },
      });
      if (requestGeneration.current !== generation) return;
      if (!result.accepted)
        throw new Error(result.message ?? `The ${action} action was not accepted.`);
      if (result.authorizationUrl)
        await ensureLocalApi().shell.openExternal(result.authorizationUrl);
    });
    if (requestGeneration.current !== generation) return;
    if (outcome._tag === "Failure") {
      const error = squashAtomCommandFailure(outcome);
      setActionErrorByProviderKey((current) => ({
        ...current,
        [server.providerKey]: error instanceof Error ? error.message : "MCP action failed.",
      }));
    }
    setPendingAction((current) =>
      current?.serverKey === nextPendingAction.serverKey &&
      current.action === nextPendingAction.action
        ? null
        : current,
    );
  };

  return (
    <div data-mcp-runtime-session={props.runtimeSessionId}>
      <McpRuntimeServerList
        actionErrorByProviderKey={actionErrorByProviderKey}
        pendingAction={pendingAction}
        authorizationAvailable={props.authorizationAvailable}
        readOnly={props.readOnly}
        detailsByProviderKey={detailsByProviderKey}
        detailsErrorByProviderKey={detailsErrorByProviderKey}
        detailsLoadingKeys={detailsLoadingKeys}
        emptyMessage={
          props.runtime.error ??
          (props.runtime.pending
            ? translate("settings.mcp.workspace.loadingExactRuntime")
            : translate("settings.mcp.workspace.runtimeEnded"))
        }
        providerDisplayName={props.providerDisplayName}
        servers={props.runtime.snapshot?.servers ?? []}
        onAction={(server, action) => void performAction(server, action)}
        onOpenSettings={props.onManageServers}
        onToggleDetails={(server, expanded) => void loadDetails(server, expanded)}
      />
    </div>
  );
}

function UpgradeRequired() {
  const translate = useInterfaceTranslator().message;
  return (
    <Empty size="compact" data-mcp-workspace-upgrade-required="true">
      <EmptyHeader>
        <EmptyTitle>{translate("settings.mcp.workspace.upgradeRequired")}</EmptyTitle>
        <EmptyDescription>
          {translate("settings.mcp.workspace.upgradeDescription")}
        </EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}

function UpgradeRequiredNotice() {
  const translate = useInterfaceTranslator().message;
  return (
    <div className="px-5 pt-4" data-mcp-workspace-upgrade-required="true">
      <Alert size="compact" variant="warning">
        <AlertTitle>{translate("settings.mcp.workspace.upgradeRequired")}</AlertTitle>
        <AlertDescription>
          {translate("settings.mcp.workspace.upgradeDescription")}
        </AlertDescription>
      </Alert>
    </div>
  );
}

function RuntimeUnavailable({
  selectedContextMissing,
  onBrowse,
}: {
  readonly selectedContextMissing: boolean;
  readonly onBrowse: () => void;
}) {
  const translate = useInterfaceTranslator().message;
  return (
    <Empty size="compact">
      <EmptyMedia variant="icon">
        <UnplugIcon />
      </EmptyMedia>
      <EmptyHeader>
        <EmptyTitle>{translate("settings.mcp.store.noSession")}</EmptyTitle>
        <EmptyDescription>
          {selectedContextMissing
            ? translate("settings.mcp.workspace.selectedRuntimeEnded")
            : translate("settings.mcp.store.noSessionDescription")}
        </EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button size="sm" variant="outline" onClick={onBrowse}>
          {translate("settings.mcp.store.browse")}
        </Button>
      </EmptyContent>
    </Empty>
  );
}

function McpWorkspaceControllerView(props: McpWorkspaceCardControllerProps) {
  const translate = useInterfaceTranslator().message;
  const settings = useServerConfigs().get(props.environmentId)?.settings;
  const runtime = useContext(McpWorkspaceRuntimeContext);
  const [activeSection, setActiveSection] = useState<McpWorkspaceSection>("servers");
  const [storeKind, setStoreKind] = useState<"mcp" | "skill">("mcp");
  const expandButtonRef = useRef<HTMLButtonElement | null>(null);
  const readOnly = !useEnvironmentScope(props.environmentId, AuthOrchestrationOperateScope);
  const selectedProvider = runtime.selectedProvider;
  const selectedProviderInstanceId = selectedProvider?.instanceId ?? null;
  const selectedProviderDisplayName =
    selectedProvider?.displayName ?? selectedProvider?.instanceId ?? props.providerDisplayName;
  const messages = useMessages();
  const summary = deriveMcpWorkspaceSummary(
    {
      configuredServers: props.configuredServers,
      nativeServers: runtime.nativeServers,
      projectCwd: props.projectCwd,
      providerDriver: selectedProvider?.driver ?? props.providerDriver,
      providerInstanceId: selectedProviderInstanceId,
      runtimeSnapshot: runtime.snapshot,
      workspaceSupported: props.workspaceSupported,
    },
    messages,
  );
  const runtimeContent = !props.workspaceSupported ? (
    <UpgradeRequired />
  ) : selectedProviderInstanceId && runtime.selectedContext ? (
    <McpExactRuntimePanel
      key={`${props.environmentId}\u0000${props.projectCwd ?? ""}\u0000${selectedProviderInstanceId}\u0000${runtime.selectedContext.threadId}\u0000${runtime.selectedContext.runtimeSessionId}`}
      authorizationAvailable={props.authorizationAvailable}
      readOnly={readOnly}
      environmentId={props.environmentId}
      providerDisplayName={selectedProviderDisplayName}
      providerInstanceId={selectedProviderInstanceId}
      projectCwd={props.projectCwd}
      runtimeSessionId={runtime.selectedContext.runtimeSessionId}
      runtime={runtime}
      threadId={runtime.selectedContext.threadId}
      onManageServers={() => setActiveSection("servers")}
    />
  ) : summary.rows.length > 0 ? (
    <div className="mcp-workspace-panel__configured" data-mcp-workspace-configured="true">
      <p>{summary.freshnessLabel}</p>
      <McpServerRows providerDisplayName={selectedProviderDisplayName} rows={summary.rows} />
    </div>
  ) : (
    <RuntimeUnavailable
      selectedContextMissing={runtime.selectedContextId !== null}
      onBrowse={() => setActiveSection("store")}
    />
  );
  const settingsSearch = {
    environment: String(props.environmentId),
    ...(selectedProviderInstanceId ? { provider: String(selectedProviderInstanceId) } : {}),
    ...(runtime.selectedContext ? { thread: String(runtime.selectedContext.threadId) } : {}),
    ...(runtime.selectedContext
      ? { runtime: String(runtime.selectedContext.runtimeSessionId) }
      : {}),
  };

  return (
    <McpWorkspaceCard
      expanded={props.expanded}
      expansionBlocked={props.expansionBlocked}
      expandButtonRef={expandButtonRef}
      providerDisplayName={selectedProviderDisplayName}
      providerDriver={selectedProvider?.driver ?? props.providerDriver}
      summary={summary}
      {...((selectedProvider?.accentColor ?? props.providerAccentColor) === undefined
        ? {}
        : { providerAccentColor: selectedProvider?.accentColor ?? props.providerAccentColor })}
      onExpand={() => props.onExpandedChange(true)}
      onSignIn={() => {
        setActiveSection("runtime");
        props.onExpandedChange(true);
      }}
      workbench={
        <WorkspaceCardDrawerShell
          activeTab={activeSection}
          ariaLabel={translate("settings.mcp.workspace.title")}
          collapseLabel={translate("settings.mcp.workspace.collapse")}
          resizeLabel={translate("settings.mcp.workspace.resize")}
          storageKey={MCP_DRAWER_STORAGE_KEY}
          tabs={[]}
          title={translate("settings.mcp.workspace.title")}
          open={props.expanded}
          {...(props.drawerAvailableHeight === undefined
            ? {}
            : { availableHeight: props.drawerAvailableHeight })}
          className="mcp-workspace-drawer"
          dataAttributes={{
            "data-mcp-workspace-drawer": "true",
            "data-workspace-card-expanded-surface": "true",
          }}
          returnFocusRef={expandButtonRef}
          showTabs={false}
          onActiveTabChange={setActiveSection}
          onOpenChange={props.onExpandedChange}
        >
          <McpWorkspacePanel
            activeSection={activeSection}
            store={
              <ExtensionStore
                key={`${props.environmentId}:${props.projectCwd}`}
                environmentId={props.environmentId}
                projectCwd={props.projectCwd}
                providerInstanceId={selectedProviderInstanceId}
                initialKind={storeKind}
                onManageInstalled={(kind) =>
                  setActiveSection(kind === "mcp" ? "servers" : "skills")
                }
              />
            }
            skills={
              <SkillsSettingsPanel
                key={`${props.environmentId}:${props.projectCwd}`}
                embedded
                environmentId={props.environmentId}
                projectCwd={props.projectCwd}
                onBrowseStore={() => {
                  setStoreKind("skill");
                  setActiveSection("store");
                }}
              />
            }
            contexts={runtime.contexts.map((context) => ({
              id: mcpRuntimeContextId(context),
              label: `${translate(
                context.state === "active"
                  ? "settings.mcp.workspace.active"
                  : "settings.mcp.workspace.ended",
              )} · ${String(context.threadId).slice(0, 8)} · ${String(context.runtimeSessionId).slice(0, 8)}`,
            }))}
            providers={deriveMcpWorkspaceProviderOptions(props.providers, settings)}
            selectedContextId={
              runtime.selectedContextId ??
              (runtime.selectedContext ? mcpRuntimeContextId(runtime.selectedContext) : null)
            }
            selectedProviderId={selectedProviderInstanceId}
            servers={
              <>
                {!props.workspaceSupported ? <UpgradeRequiredNotice /> : null}
                <McpServersSettingsPanel
                  embedded
                  onBrowseStore={() => {
                    setStoreKind("mcp");
                    setActiveSection("store");
                  }}
                  showRuntimeSelector={false}
                  search={settingsSearch}
                  onProviderChange={runtime.selectProvider}
                />
              </>
            }
            runtime={runtimeContent}
            onActiveSectionChange={(section) => {
              if (
                section === "store" &&
                (activeSection === "servers" || activeSection === "skills")
              ) {
                setStoreKind(activeSection === "servers" ? "mcp" : "skill");
              }
              setActiveSection(section);
            }}
            onContextChange={runtime.selectContext}
            onProviderChange={(providerId) =>
              runtime.selectProvider(providerId as ProviderInstanceId)
            }
          />
        </WorkspaceCardDrawerShell>
      }
    />
  );
}

export function McpWorkspaceCardController(props: McpWorkspaceCardControllerProps) {
  return <McpWorkspaceControllerView {...props} />;
}

export function McpWorkspacePeekController(
  props: Pick<
    McpWorkspaceCardControllerProps,
    | "configuredServers"
    | "environmentId"
    | "projectCwd"
    | "providerDisplayName"
    | "providerDriver"
    | "providerInstanceId"
    | "runtimeSessionId"
    | "threadId"
    | "workspaceSupported"
  > & {
    readonly blocked: boolean;
    readonly position: "previous" | "next";
    readonly requestActivation: () => void;
  },
) {
  const runtime = useContext(McpWorkspaceRuntimeContext);
  const messages = useMessages();
  const selectedProviderInstanceId =
    runtime.selectedProvider?.instanceId ?? props.providerInstanceId;
  const selectedProviderDisplayName =
    runtime.selectedProvider?.displayName ??
    runtime.selectedProvider?.instanceId ??
    props.providerDisplayName;
  const content = (runtime: McpRuntimeWorkspaceState) => (
    <McpWorkspacePeek
      blocked={props.blocked}
      position={props.position}
      providerDisplayName={selectedProviderDisplayName}
      summary={deriveMcpWorkspaceSummary(
        {
          configuredServers: props.configuredServers,
          nativeServers: runtime.nativeServers,
          projectCwd: props.projectCwd,
          providerDriver: runtime.selectedProvider?.driver ?? props.providerDriver,
          providerInstanceId: selectedProviderInstanceId,
          runtimeSnapshot: runtime.snapshot,
          workspaceSupported: props.workspaceSupported,
        },
        messages,
      )}
      requestActivation={props.requestActivation}
    />
  );
  return content(runtime);
}
