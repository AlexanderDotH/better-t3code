import { createFileRoute } from "@tanstack/react-router";

import { AgentAppsPage } from "../components/agent-apps/AgentAppsPage";

export const Route = createFileRoute("/_chat/apps/")({
  component: AgentAppsPage,
});
