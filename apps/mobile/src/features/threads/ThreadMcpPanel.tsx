import type { ScopedThreadRef } from "@t3tools/contracts";
import { AppText } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { useMobileInterfaceTranslator } from "../../localization/useMobileInterfaceTranslator";
import { agentSettingsEnvironment } from "../../state/agent-settings";
import { useThreadShell } from "../../state/entities";
import { useEnvironmentQuery } from "../../state/query";
import { McpRuntimeSession } from "../settings/mcp/McpRuntimePanel";
import { ThreadPanelSheet } from "./ThreadPanelSheet";
import { selectThreadMcpContext } from "./threadMcpStatus";

export function ThreadMcpPanel(props: {
  readonly threadRef: ScopedThreadRef;
  readonly onClose: () => void;
}) {
  const t = useMobileInterfaceTranslator();
  const { environmentId, threadId } = props.threadRef;
  const thread = useThreadShell(props.threadRef);
  const providerInstanceId =
    thread?.runtime?.providerInstanceId ?? thread?.modelSelection.instanceId;
  const contexts = useEnvironmentQuery(
    providerInstanceId
      ? agentSettingsEnvironment.mcp.runtimeContextProjection({
          environmentId,
          input: { providerInstanceId },
        })
      : null,
  );
  const context = selectThreadMcpContext(contexts.data?.contexts ?? [], threadId);
  return (
    <ThreadPanelSheet title={t.message("mobile.panels.mcp")} onClose={props.onClose}>
      {contexts.error ? (
        <>
          <AppText selectable className="text-sm text-foreground-muted">
            {contexts.error}
          </AppText>
          <Button label={t.message("common.retry")} onPress={contexts.refresh} />
        </>
      ) : context ? (
        <McpRuntimeSession
          key={context.runtimeSessionId}
          environmentId={environmentId}
          context={context}
        />
      ) : (
        <AppText className="text-sm text-foreground-muted">
          {t.message(
            providerInstanceId && contexts.data === null
              ? "common.loading"
              : "settings.mcp.workspace.noActiveSession",
          )}
        </AppText>
      )}
    </ThreadPanelSheet>
  );
}
