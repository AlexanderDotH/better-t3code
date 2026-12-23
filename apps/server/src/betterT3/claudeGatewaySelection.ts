import type { ModelSelection } from "@t3tools/contracts";
import { getProviderOptionCurrentValue, getProviderOptionDescriptors } from "@t3tools/shared/model";

import type { CompiledClaudeModelSelection } from "../claudeModelOptions.ts";
import type { ClaudeGatewayModelProfile } from "../provider/Drivers/ClaudeGatewayCatalog.ts";

// A gateway serves Fast Mode as a separate model id; Claude's own fastMode setting never applies.
export function compileClaudeGatewaySelection(
  selection: ModelSelection,
  profile: ClaudeGatewayModelProfile,
): CompiledClaudeModelSelection {
  const descriptors = getProviderOptionDescriptors({
    caps: profile.capabilities,
    selections: selection.options,
  });
  const current = (id: string) =>
    getProviderOptionCurrentValue(descriptors.find((descriptor) => descriptor.id === id));
  const selectedEffort = current("effort");
  const effort = typeof selectedEffort === "string" ? selectedEffort : undefined;
  const apiModelId =
    current("fastMode") === true && profile.fastModelId !== undefined
      ? profile.fastModelId
      : profile.baseModelId;
  return {
    apiModelId,
    effort,
    promptEffort: undefined,
    settings: {},
    pinnedAlias: undefined,
    queryIdentity: JSON.stringify({ apiModelId, effort: effort ?? null, settings: {} }),
  };
}
