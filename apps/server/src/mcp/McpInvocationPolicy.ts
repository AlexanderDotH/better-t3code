import { isDeepPlanExplorerTool } from "../fetch/FetchWorkerPolicy.ts";
import type { McpInvocationScope } from "./McpInvocationContext.ts";
import { TOOL_CALL, TOOL_SEARCH } from "./McpToolExposure.ts";
import { isDeepPlanReviewerTool } from "./toolkits/deep-plan/toolNames.ts";

const chatTools = new Set([
  "agent_ui",
  "device_list",
  "device_screenshot",
  "html_preview",
  "html_render",
  "knowledge_graph_query",
  "list_agents",
  "list_scheduled_tasks",
  "list_thread_pull_requests",
  "orchestrator_capabilities",
  "preview_snapshot",
  "preview_status",
  "preview_wait_for",
  "project_agent_list",
  "project_context",
  "read_pull_request_guide",
  "subagent_models",
  "subagent_wait",
  "t3_environment_links",
  "t3_environment_read",
  "t3_preview_list",
  "t3_project_list",
  "t3_project_read",
  "t3_thread_list",
  "t3_thread_read",
  "t3_thread_search",
  "t3_thread_wait",
  "t3_vault_search",
  "t3_worktree_list",
  "t3_worktree_status",
  "thread_context",
  "wait_agent",
  "workspace_context",
  "workspace_find",
  "workspace_read",
]);

export const blocksExternalMcp = (scope: McpInvocationScope) =>
  (scope.thread?.interactionMode !== undefined && scope.thread.interactionMode !== "default") ||
  scope.workspaceOnly === true ||
  scope.capabilities.has("deep-plan-chat-read") ||
  scope.deepPlan?.phase === "planning" ||
  scope.deepPlan?.phase === "review" ||
  scope.deepPlan?.readOnly === true;

export function denial(
  scope: McpInvocationScope | undefined,
  name: string,
  payload?: unknown,
): string | undefined {
  if (scope === undefined || name === TOOL_SEARCH || name === TOOL_CALL) return undefined;
  if (scope.capabilities.has("deep-plan-chat-read") && !isDeepPlanExplorerTool(name)) {
    return "Deep Plan explorers can only inspect their workspace and selected chats.";
  }
  if (
    scope.workspaceOnly &&
    !scope.capabilities.has("deep-plan-chat-read") &&
    (name === "t3_thread_read" || !isDeepPlanExplorerTool(name))
  ) {
    return "Fetch workers can only inspect their workspace.";
  }
  if (scope.deepPlan?.phase === "review" && !isDeepPlanReviewerTool(name)) {
    return "Deep Plan reviewers can only inspect their workspace and assigned review.";
  }
  if (
    (scope.deepPlan?.phase === "planning" || scope.deepPlan?.readOnly) &&
    name === "workspace_edit"
  ) {
    return "This Deep Plan turn cannot edit workspace files.";
  }
  if (
    (scope.thread?.interactionMode === "chat" ||
      scope.client?.narrowedTo?.interactionMode === "chat") &&
    (!chatTools.has(name) ||
      (name === "preview_snapshot" &&
        typeof payload === "object" &&
        payload !== null &&
        "save" in payload &&
        payload.save === true))
  ) {
    return "Chat mode only reads. Tell the user to switch to Build to carry this out; do not retry.";
  }
  return undefined;
}
