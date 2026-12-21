import { settlePromise, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { useSettingsCommand } from "../settings/useSettingsMutation";
import { ensureLocalApi } from "~/localApi";
import { useAtomQueryRunner } from "~/state/use-atom-query-runner";
import type {
  EnvironmentId,
  McpRuntimeSnapshot,
  McpRuntimeAction,
  McpRuntimeServer,
  McpRuntimeServerDetailsResult,
  ProviderInstanceId,
  RuntimeSessionId,
  ThreadId,
} from "@t3tools/contracts";
import { useRef, useState, useEffect } from "react";
import { useInterfaceTranslator } from "~/hooks/useInterfaceTranslator";
import { agentSettingsEnvironment } from "~/state/agentSettings";
import { McpRuntimeServerList, type McpRuntimeActionPending } from "./McpRuntimeServerList";
interface RuntimePanelProps {
  readonly authorizationAvailable: boolean;
  readonly readOnly: boolean;
  readonly environmentId: EnvironmentId;
  readonly providerDisplayName: string;
  readonly providerInstanceId: ProviderInstanceId;

  readonly runtimeSessionId: RuntimeSessionId;
  readonly runtime: { snapshot: McpRuntimeSnapshot | null; error: string | null; pending: boolean };
  readonly serverName?: string;
  readonly threadId: ThreadId;
  readonly onManageServers: () => void;
}

export function McpExactRuntimePanel(props: RuntimePanelProps) {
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
        servers={
          props.runtime.snapshot?.servers.filter(
            (server) =>
              !props.serverName ||
              server.name === props.serverName ||
              server.providerKey === props.serverName ||
              server.serverId === props.serverName,
          ) ?? []
        }
        onAction={(server, action) => void performAction(server, action)}
        onOpenSettings={props.onManageServers}
        onToggleDetails={(server, expanded) => void loadDetails(server, expanded)}
      />
    </div>
  );
}
