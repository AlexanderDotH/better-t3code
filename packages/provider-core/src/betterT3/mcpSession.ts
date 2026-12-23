import type { DeepPlanExecutionContext, McpServerDefinition } from "@t3tools/contracts";

export interface BetterT3McpSessionTools {
  /** Names to switch off even if the provider loads its own copy. */
  readonly disabledServers?: ReadonlyArray<string>;
  readonly legacyServers?: ReadonlyArray<McpServerDefinition>;
}

export interface BetterT3McpSessionConfig {
  readonly agentEnvironment?: Readonly<Record<string, string>>;
  readonly deepPlan?: DeepPlanExecutionContext;
}

export function agentEnvironmentForSession(config?: {
  readonly agentDeviceEnvironment?: Readonly<Record<string, string>>;
  readonly agentEnvironment?: Readonly<Record<string, string>>;
}) {
  const device = config?.agentDeviceEnvironment;
  const agent = config?.agentEnvironment;
  if (!device) return agent;
  if (!agent) return device;
  const separator = device.PATH_SEPARATOR ?? agent.PATH_SEPARATOR ?? ":";
  const shimPaths = [...new Set([device.PATH, agent.PATH].filter(Boolean))].join(separator);
  return { ...agent, ...device, ...(shimPaths ? { PATH: shimPaths } : {}) };
}
