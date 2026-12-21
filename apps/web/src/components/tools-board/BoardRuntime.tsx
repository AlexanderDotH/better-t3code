import { useAtomValue } from "@effect/atom-react";
import { Atom, AsyncResult } from "effect/reactivity";
import { useGT } from "gt-react";
import { useState } from "react";
import {
  type EnvironmentId,
  type ProviderInstanceId,
  type McpRuntimeServer,
  type ServerProvider,
  AuthOrchestrationOperateScope,
} from "@t3tools/contracts";
import { agentSettingsEnvironment } from "~/state/agentSettings";
import { useEnvironment } from "~/state/environments";
import { useEnvironmentScope } from "~/state/session";
import { McpExactRuntimePanel } from "../mcp-management/McpExactRuntimePanel";
import {
  selectMcpRuntimeContext,
  useMcpManagementRuntime,
} from "../mcp-management/mcpManagementRuntime";
import { mcpRuntimeContextId, toMcpRuntimeContextView } from "../mcp-management/mcpManagementView";
import { Select, SelectTrigger, SelectValue, SelectItem, SelectPopup } from "../ui/select";

// One subscription per provider. The shared lane combines observations from all active sessions.
const runtimeServersAtom = Atom.family((key: string) => {
  const [environmentId, providerIds] = JSON.parse(key) as [EnvironmentId, ProviderInstanceId[]];
  return Atom.make((get) =>
    providerIds.flatMap((providerInstanceId) => {
      const contexts = AsyncResult.getOrElse(
        get(
          agentSettingsEnvironment.mcp.runtimeContextProjection({
            environmentId,
            input: { providerInstanceId },
          }),
        ),
        () => null,
      );
      const context =
        contexts &&
        selectMcpRuntimeContext({ contexts: contexts.contexts, selectedContextId: null });
      if (context?.state !== "active") return [];
      const snapshot = AsyncResult.getOrElse(
        get(
          agentSettingsEnvironment.mcp.runtimeProjection({
            environmentId,
            input: {
              providerInstanceId,
              threadId: context.threadId,
              runtimeSessionId: context.runtimeSessionId,
            },
          }),
        ),
        () => null,
      );
      return snapshot?.servers ?? [];
    }),
  ).pipe(Atom.withLabel("tools-board-runtime"));
});

export function useRuntimeServers(
  environmentId: EnvironmentId,
  ids: readonly ProviderInstanceId[],
): readonly McpRuntimeServer[] {
  return useAtomValue(runtimeServersAtom(JSON.stringify([environmentId, ids])));
}

export function BoardRuntime({
  environmentId,
  provider,
  serverName,
  onManage,
}: {
  environmentId: EnvironmentId;
  provider: ServerProvider;
  serverName: string;
  onManage: () => void;
}) {
  const gt = useGT();
  const environment = useEnvironment(environmentId);
  const readOnly = !useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const [selectedContextId, selectContext] = useState<string | null>(null);
  const runtime = useMcpManagementRuntime({
    enabled: true,
    environmentId,
    providerInstanceId: provider.instanceId,
    workspaceVersion: environment?.serverConfig?.environment.capabilities.mcpWorkspaceVersion,
    selectedContextId,
  });
  const context = runtime.selectedContext;
  const label = provider.displayName || provider.instanceId;
  const error = runtime.runtimeError ?? runtime.contextError;
  const observed = runtime.snapshot?.servers.some(
    (server) =>
      server.name === serverName ||
      server.providerKey === serverName ||
      server.serverId === serverName,
  );
  return (
    <section className="space-y-2 border-t pt-3">
      <div className="flex items-center justify-between gap-3">
        <h4 className="truncate text-sm font-medium">{label}</h4>
        {runtime.contexts.length > 1 ? (
          <Select
            value={context ? mcpRuntimeContextId(context) : null}
            onValueChange={selectContext}
          >
            <SelectTrigger aria-label={gt`Session`}>
              <SelectValue>
                {context ? toMcpRuntimeContextView(context).label : gt`Session`}
              </SelectValue>
            </SelectTrigger>
            <SelectPopup>
              {runtime.contexts.map(toMcpRuntimeContextView).map((item) => (
                <SelectItem key={item.id} value={item.id}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        ) : null}
      </div>
      {context && observed ? (
        <McpExactRuntimePanel
          key={mcpRuntimeContextId(context)}
          environmentId={environmentId}
          providerDisplayName={label}
          providerInstanceId={provider.instanceId}
          runtimeSessionId={context.runtimeSessionId}
          threadId={context.threadId}
          authorizationAvailable={environment?.entry.target._tag === "PrimaryConnectionTarget"}
          readOnly={readOnly}
          runtime={{ snapshot: runtime.snapshot, error, pending: runtime.isLoading }}
          onManageServers={onManage}
          serverName={serverName}
        />
      ) : (
        <p className="text-xs text-muted-foreground">
          {error ?? (runtime.isLoading ? gt`Loading…` : gt`No session has reported this server.`)}
        </p>
      )}
    </section>
  );
}
