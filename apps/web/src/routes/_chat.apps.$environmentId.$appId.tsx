import type { AgentAppId, EnvironmentId } from "@t3tools/contracts";
import { createFileRoute } from "@tanstack/react-router";

import { AgentAppPage } from "../components/agent-apps/AgentAppPage";

export interface AgentAppSearch {
  readonly manage?: true;
}

export const Route = createFileRoute("/_chat/apps/$environmentId/$appId")({
  validateSearch: (raw: Record<string, unknown>): AgentAppSearch =>
    raw.manage === true || raw.manage === "true" ? { manage: true } : {},
  component: AgentAppRoute,
});

function AgentAppRoute() {
  const { environmentId, appId } = Route.useParams();
  const { manage } = Route.useSearch();
  return (
    <AgentAppPage
      key={`${environmentId}:${appId}`}
      environmentId={environmentId as EnvironmentId}
      appId={appId as AgentAppId}
      manage={manage === true}
    />
  );
}
