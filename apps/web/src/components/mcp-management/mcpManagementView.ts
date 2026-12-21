import type { McpRuntimeContext } from "@t3tools/contracts";

export interface McpRuntimeContextView {
  readonly id: string;
  readonly runtimeSessionId: string;
  readonly threadId: string;
  readonly label: string;
  readonly live: boolean;
}

export function mcpRuntimeContextId(context: McpRuntimeContext): string {
  return `${context.threadId}:${context.runtimeSessionId}`;
}

export function toMcpRuntimeContextView(context: McpRuntimeContext): McpRuntimeContextView {
  const project = context.projectCwd?.match(/([^\\/]+)[\\/]?$/u)?.[1];
  const label = [project, context.threadTitle].filter(Boolean).join(" · ");
  return {
    id: mcpRuntimeContextId(context),
    runtimeSessionId: String(context.runtimeSessionId),
    threadId: String(context.threadId),
    label: label || String(context.threadId),
    live: context.state === "active",
  };
}
