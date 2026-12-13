import type { McpProviderSessionConfig } from "@t3tools/provider-core/server/mcpSession";

import { isDeepPlanToolForPhase } from "../mcp/toolkits/deep-plan/toolNames.ts";

export function deepPlanContextForSession(session: McpProviderSessionConfig | undefined) {
  return session?.capabilities?.has("deep-plan") ? session.deepPlan : undefined;
}

export function isBoundDeepPlanTool(
  session: McpProviderSessionConfig | undefined,
  toolName: string,
) {
  const context = deepPlanContextForSession(session);
  return context !== undefined && isDeepPlanToolForPhase(context.phase, toolName);
}
