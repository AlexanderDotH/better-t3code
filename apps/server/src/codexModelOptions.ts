import type { ModelSelection } from "@t3tools/contracts";
import {
  getModelSelectionBooleanOptionValue,
  getModelSelectionStringOptionValue,
} from "@t3tools/shared/model";

import { canonicalServiceTier } from "./betterT3/codexServiceTier.ts";

export { CODEX_FAST_SERVICE_TIER } from "./betterT3/codexServiceTier.ts";

export function getCodexServiceTierOptionValue(
  modelSelection: ModelSelection | null | undefined,
): string | undefined {
  const tier =
    getModelSelectionStringOptionValue(modelSelection, "serviceTier") ??
    (getModelSelectionBooleanOptionValue(modelSelection, "fastMode") === true ? "fast" : undefined);
  return canonicalServiceTier(modelSelection, tier);
}
