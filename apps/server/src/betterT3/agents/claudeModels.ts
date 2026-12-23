import {
  resolveClaudeDiscoveredModels,
  type ClaudeDiscoveredModel,
} from "../../provider/Drivers/ClaudeDiscoveredModels.ts";
import type { ClaudeGatewayCatalog } from "../../provider/Drivers/ClaudeGatewayCatalog.ts";

export interface BetterT3ClaudeProbe {
  readonly gatewayCatalog?: ClaudeGatewayCatalog;
  readonly discoveredModels?: ReadonlyArray<ClaudeDiscoveredModel>;
}

const optionalDiscoveredString = (value: unknown) =>
  typeof value === "string" && value.trim() ? value.trim() : undefined;
function parseSupportedEffortLevels(value: unknown): ReadonlyArray<string> | undefined {
  if (!Array.isArray(value)) return undefined;
  return value.flatMap((effort) => {
    const parsed = optionalDiscoveredString(effort);
    return parsed ? [parsed] : [];
  });
}

function parseClaudeInitializationModel(value: unknown): ClaudeDiscoveredModel | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const model = value as Record<string, unknown>;
  const modelId = optionalDiscoveredString(model.value);
  const displayName = optionalDiscoveredString(model.displayName);
  if (!modelId || !displayName) return undefined;

  const resolvedModel = optionalDiscoveredString(model.resolvedModel);
  const description = optionalDiscoveredString(model.description);
  const supportedEffortLevels = parseSupportedEffortLevels(model.supportedEffortLevels);

  return {
    value: modelId,
    displayName,
    ...(resolvedModel ? { resolvedModel } : {}),
    ...(description ? { description } : {}),
    ...(typeof model.supportsEffort === "boolean" ? { supportsEffort: model.supportsEffort } : {}),
    ...(supportedEffortLevels ? { supportedEffortLevels } : {}),
    ...(typeof model.supportsAdaptiveThinking === "boolean"
      ? { supportsAdaptiveThinking: model.supportsAdaptiveThinking }
      : {}),
    ...(typeof model.supportsFastMode === "boolean"
      ? { supportsFastMode: model.supportsFastMode }
      : {}),
    ...(typeof model.supportsAutoMode === "boolean"
      ? { supportsAutoMode: model.supportsAutoMode }
      : {}),
  };
}

export function parseClaudeInitializationModels(
  value: unknown,
): ReadonlyArray<ClaudeDiscoveredModel> {
  if (!Array.isArray(value)) return [];
  return value.flatMap((model) => {
    const parsed = parseClaudeInitializationModel(model);
    return parsed ? [parsed] : [];
  });
}

export const betterT3DiscoveredModels = (
  models: ReadonlyArray<unknown> | undefined,
): BetterT3ClaudeProbe =>
  models?.length ? { discoveredModels: parseClaudeInitializationModels(models) } : {};

/** Models of a configured gateway, with the profile its catalog gives them. */
export const betterT3GatewayModels = (probe: BetterT3ClaudeProbe | undefined) =>
  probe?.gatewayCatalog && probe.discoveredModels?.length
    ? resolveClaudeDiscoveredModels([], probe.discoveredModels, probe.gatewayCatalog)
    : [];
