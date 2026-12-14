import {
  ThreadId,
  type EnvironmentId,
  type OrchestrationV2Subagent,
  type ScopedThreadRef,
  type ServerProvider,
  type SubagentId,
} from "@t3tools/contracts";
import type { TimestampFormat } from "@t3tools/contracts/settings";
import {
  isActiveSubagentStatus,
  projectedSubagentsToRuntime,
} from "@t3tools/client-runtime/state/subagentRuntime";
import { subagentThreadTarget } from "@t3tools/client-runtime/state/thread-subagents";
import { threadKey } from "@t3tools/client-runtime/state/entities";
import { useNavigate } from "@tanstack/react-router";
import { useSideThreadTrigger } from "../hooks/useSideThreadTrigger";
import { openLinkedThreadRead } from "../lib/sideChatPane";
import { useHiddenThreadKeys, useReopenedRemoteTasks } from "../state/entities";
import { readEnvironment } from "../state/environments";
import { useLinkedEnvironments } from "../state/peerLinks";
import type { TimelineRowSharedState } from "./chat/timelineRowContext";
import { isFetchAgent } from "@t3tools/client-runtime/state/subagent-display";
import { FetchAgentDialog } from "./chat/FetchAgentDialog";
import { useState } from "react";
import {
  runtimeSubagentSummary,
  runtimeSubagentTranscript,
} from "./subagents/subagentPresentation";
import { ChatAgentStack } from "./ChatAgentStack";
import { SubagentTranscriptDialog } from "./SubagentTranscriptDialog";

export function ThreadSubagents({
  threadRef,
  subagents,
  providersByEnvironment,
  markdownCwd,
  timestampFormat,
  streamingMotionEnabled = true,
  onOpenThread,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly subagents: ReadonlyArray<OrchestrationV2Subagent>;
  readonly providersByEnvironment: ReadonlyMap<EnvironmentId, ReadonlyArray<ServerProvider>>;
  readonly onOpenThread?: TimelineRowSharedState["onOpenThread"];
  readonly markdownCwd?: string | undefined;
  readonly timestampFormat: TimestampFormat;
  readonly streamingMotionEnabled?: boolean;
}) {
  const [selectedId, setSelectedId] = useState<SubagentId | null>(null);
  const navigate = useNavigate();
  const trigger = useSideThreadTrigger();
  const reopened = useReopenedRemoteTasks(threadRef);
  const hidden = useHiddenThreadKeys();
  const links = useLinkedEnvironments(
    subagents.some((agent) => agent.remoteChild) ? threadRef.environmentId : null,
  );
  const visible = subagents.filter((agent) => {
    const child =
      agent.remoteChild ??
      (agent.childThreadId && {
        threadId: agent.childThreadId,
        environmentId: threadRef.environmentId,
      });
    return !child || !hidden.has(threadKey(child));
  });
  const runtimeAgents = projectedSubagentsToRuntime(
    visible.map((agent) =>
      reopened.has(agent.id)
        ? { ...agent, status: "running" as const, completedAt: null, startedAt: null }
        : agent,
    ),
  );
  const runtimeById = new Map(runtimeAgents.map((agent) => [agent.id, agent]));
  const sourcesById = new Map<string, OrchestrationV2Subagent>(
    subagents.map((agent) => [agent.id, agent]),
  );
  const providersBySubagent = new Map<SubagentId, ServerProvider>();
  const agents = runtimeAgents.map((agent) => {
    const summary = runtimeSubagentSummary(agent);
    const sourceId = agent.kind === "workflow_agent" ? (agent.parentAgentId ?? agent.id) : agent.id;
    const source = sourcesById.get(sourceId);
    if (!source) return summary;

    const providerEnvironment = source.remoteChild?.environmentId ?? threadRef.environmentId;
    const provider = providersByEnvironment
      .get(providerEnvironment)
      ?.find((entry) => entry.instanceId === source.providerInstanceId);
    const driver = source.remoteChild === undefined ? source.driver : (provider?.driver ?? null);
    if (provider && provider.driver === driver) providersBySubagent.set(summary.id, provider);
    return {
      ...summary,
      providerInstanceId: source.providerInstanceId,
      providerDriver: driver,
    };
  });
  const selected = selectedId === null ? undefined : runtimeById.get(selectedId);
  const fetch = selected && isFetchAgent(sourcesById.get(selected.id));
  const detail = selected && !fetch ? runtimeSubagentTranscript(selected) : null;

  return (
    <>
      <ChatAgentStack
        subagents={agents}
        providersBySubagent={providersBySubagent}
        hasActiveAgents={runtimeAgents.some((agent) => isActiveSubagentStatus(agent.status))}
        selectedSubagentId={selectedId}
        triggerForAgent={(id) => {
          const agent = runtimeById.get(id);
          const source = sourcesById.get(id);
          if (
            !agent ||
            !onOpenThread ||
            isFetchAgent(source) ||
            (!agent.childThreadId && !source?.remoteChild)
          )
            return { onClick: () => setSelectedId(id) };
          return trigger((intent) => {
            const target = subagentThreadTarget(
              source ?? {
                childThreadId: agent.childThreadId ? ThreadId.make(agent.childThreadId) : null,
              },
              threadRef.environmentId,
              (environmentId) => {
                const environment = readEnvironment(environmentId);
                return environment
                  ? { connected: environment.connection.phase === "connected" }
                  : undefined;
              },
              (environmentId) => links.has(environmentId),
            );
            if (!target) return;
            if (target.linked) {
              openLinkedThreadRead({
                panelRef: threadRef,
                target: {
                  environmentId: target.environmentId,
                  threadId: target.threadId,
                  ...target.linked,
                  title: agent.title,
                },
                intent,
                navigate,
              });
            } else onOpenThread(target.threadId, target.environmentId, intent);
          });
        }}
      />
      {fetch ? (
        <FetchAgentDialog
          title={selected.title}
          status={selected.status}
          agent={selected}
          onClose={() => setSelectedId(null)}
        />
      ) : (
        <SubagentTranscriptDialog
          open={selected !== undefined}
          onOpenChange={(open) => {
            if (!open) setSelectedId(null);
          }}
          subagent={detail}
          isLoading={selectedId !== null && detail === null}
          errorMessage={null}
          threadRef={threadRef}
          timestampFormat={timestampFormat}
          streamingMotionEnabled={streamingMotionEnabled}
          {...(markdownCwd ? { markdownCwd } : {})}
        />
      )}
    </>
  );
}
