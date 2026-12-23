import type { ModelSelection } from "@t3tools/contracts";
import { getModelSelectionBooleanOptionValue } from "@t3tools/shared/model";

export const CODEX_DEFAULT_SERVICE_TIER = "default";
export const CODEX_FAST_SERVICE_TIER = "priority";
export const LEGACY_CODEX_FAST_SERVICE_TIER = "fast";

/** Codex now calls the fast tier `priority`. An old Fast switch that is off asks for the default tier. */
export function canonicalServiceTier(
  modelSelection: ModelSelection | null | undefined,
  tier: string | undefined,
): string | undefined {
  if (tier === LEGACY_CODEX_FAST_SERVICE_TIER) return CODEX_FAST_SERVICE_TIER;
  if (tier !== undefined) return tier;
  return getModelSelectionBooleanOptionValue(modelSelection, "fastMode") === false
    ? CODEX_DEFAULT_SERVICE_TIER
    : undefined;
}
