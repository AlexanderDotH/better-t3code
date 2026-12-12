import {
  deriveProjectIndexActions,
  type ProjectIndexClientApi,
} from "@t3tools/client-runtime/project-indexing";
import {
  resolveProjectIndexSettings,
  type EnvironmentId,
  type ProjectId,
  type ThreadId,
} from "@t3tools/contracts";

import { useInterfaceTranslator } from "../../hooks/useInterfaceTranslator";
import { ProjectIndexEntityBrowser } from "../project-indexing/ProjectIndexEntityBrowser";
import { ProjectIndexProgress } from "../project-indexing/ProjectIndexProgress";
import { useProjectIndexController } from "../project-indexing/useProjectIndexController";
import { Button } from "../ui/button";
import { useAtomValue } from "@effect/atom-react";
import { useState } from "react";
import { knowledgeGraphEnvironment } from "~/state/knowledgeGraph";
import { projectIndexEnvironment } from "~/state/projectIndexing";
import { useAtomCommand } from "~/state/use-atom-command";
import { ProjectIntelligencePanel } from "./ProjectIntelligencePanel";

interface PanelProps {
  readonly intelligence?: boolean;
  readonly currentTask?: string | undefined;
  readonly onAddContext?: ((value: string) => void) | undefined;
  readonly api: ProjectIndexClientApi;
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly threadId?: ThreadId;
  readonly onOpenSource: (path: string, line: number | null) => void;
  readonly onOpenSettings?: (() => void) | undefined;
}

function AdvancedGraph(
  props: PanelProps & {
    state: ReturnType<typeof useProjectIndexController>;
    scope: { projectId: ProjectId; threadId?: ThreadId };
  },
) {
  const { controller, snapshot } = props.state;
  const status = snapshot.status;
  const { message } = useInterfaceTranslator();
  const canStart = useAtomValue(projectIndexEnvironment.start.permissionAtom(props.environmentId));
  const canRebuild = useAtomValue(
    knowledgeGraphEnvironment.rebuild.permissionAtom(props.environmentId),
  );
  const rebuild = useAtomCommand(knowledgeGraphEnvironment.rebuild);
  const [pending, setPending] = useState(false);
  const [generation, setGeneration] = useState(0);
  if (!status) return null;
  const enabled = resolveProjectIndexSettings(status.settings, status.defaults).enabled;
  if (!enabled && status.settings.lightweightEnabled === false)
    return (
      <p className="text-sm text-muted-foreground">{message("projectIndexing.graphDisabled")}</p>
    );
  const actions = deriveProjectIndexActions(status);
  const permitted = enabled ? canStart && (actions.canStart || actions.canRebuild) : canRebuild;
  const reindex = async () => {
    if (!permitted || pending) return;
    setPending(true);
    if (enabled) await controller.start(false).catch(() => undefined);
    else
      await rebuild({
        environmentId: props.environmentId,
        input: { scope: props.scope, mode: "incremental" },
      });
    setPending(false);
    setGeneration(generation + 1);
    await controller.refresh().catch(() => undefined);
  };
  return (
    <ProjectIntelligencePanel
      key={JSON.stringify([status.scope.workspaceFingerprint, enabled])}
      api={props.api}
      environmentId={props.environmentId}
      scope={props.scope}
      currentTask={props.currentTask ?? ""}
      status={status}
      invalidationEpoch={snapshot.invalidationEpoch + generation}
      onOpenSource={props.onOpenSource}
      onAddContext={props.onAddContext}
      onReindex={
        permitted && !pending && snapshot.pendingAction === null ? () => void reindex() : undefined
      }
      onRefresh={() => void controller.refresh().catch(() => undefined)}
    />
  );
}

export function ProjectIndexGraphPanelController(props: PanelProps) {
  const { message } = useInterfaceTranslator();
  const scope = {
    projectId: props.projectId,
    ...(props.threadId ? { threadId: props.threadId } : {}),
  };
  const state = useProjectIndexController(props.api, scope);
  const { controller, snapshot } = state;
  const [explorer, setExplorer] = useState(false);
  const status = snapshot.status;

  return (
    <div className="min-h-0 flex-1 space-y-4 overflow-auto p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="space-y-1">
          <h2 className="text-sm font-medium">{message("projectIndexing.graph")}</h2>
          {!props.intelligence && (
            <p className="text-xs text-muted-foreground">
              {message("projectIndexing.graphDescription")}
            </p>
          )}
        </div>
        {props.onOpenSettings ? (
          <Button size="xs" variant="outline" onClick={props.onOpenSettings}>
            {message("projectIndexing.openSettings")}
          </Button>
        ) : null}
      </div>
      {snapshot.error ? (
        <div role="alert" className="space-y-2 text-sm">
          <p className="break-words text-destructive">{snapshot.error}</p>
          <Button
            size="xs"
            variant="outline"
            disabled={snapshot.loading}
            onClick={() => void controller.refresh().catch(() => undefined)}
          >
            {message("projectIndexing.retry")}
          </Button>
        </div>
      ) : null}
      {status === null && snapshot.error === null ? (
        <p role="status" className="text-sm text-muted-foreground">
          {message("projectIndexing.loading")}
        </p>
      ) : null}
      {props.intelligence && status ? (
        <AdvancedGraph {...props} state={state} scope={scope} />
      ) : null}
      {props.intelligence &&
      status &&
      resolveProjectIndexSettings(status.settings, status.defaults).enabled ? (
        <details onToggle={(event) => setExplorer(event.currentTarget.open)}>
          <summary className="cursor-pointer text-xs text-muted-foreground">
            {message("projectIndexing.indexDetails")}
          </summary>
          {explorer && <ProjectIndexProgress status={status} />}
        </details>
      ) : null}
      {!props.intelligence && status ? <ProjectIndexProgress status={status} /> : null}
      {(!props.intelligence || explorer) &&
      status &&
      resolveProjectIndexSettings(status.settings, status.defaults).enabled ? (
        <ProjectIndexEntityBrowser
          api={props.api}
          query={controller.query}
          environmentId={props.environmentId}
          scope={scope}
          revision={status.revision}
          workspaceFingerprint={status.scope.workspaceFingerprint}
          invalidationEpoch={snapshot.invalidationEpoch}
          onRefresh={() => void controller.refresh().catch(() => undefined)}
          onOpenSource={props.onOpenSource}
        />
      ) : status && !props.intelligence ? (
        <p className="py-4 text-sm text-muted-foreground">
          {message(
            status.defaults?.enabled === false
              ? "projectIndexing.masterOff"
              : "projectIndexing.graphDisabled",
          )}
        </p>
      ) : null}
    </div>
  );
}
