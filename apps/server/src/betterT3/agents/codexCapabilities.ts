import type { ServerProviderModel } from "@t3tools/contracts";

import { CODEX_FAST_SERVICE_TIER } from "../../codexModelOptions.ts";

interface CodexCatalogTiers {
  readonly additionalSpeedTiers?: ReadonlyArray<string>;
  readonly defaultServiceTier?: string | null;
  readonly serviceTiers?: ReadonlyArray<{
    readonly id: string;
    readonly name: string;
    readonly description: string;
  }>;
}

const canonicalTier = (id: string) => (id === "fast" ? CODEX_FAST_SERVICE_TIER : id);

/** Older catalogs name the fast tier `fast`, newer ones `priority`; one entry remains for both. */
export function withBetterT3ServiceTiers<Model extends CodexCatalogTiers>(model: Model): Model {
  const listed =
    model.serviceTiers && model.serviceTiers.length > 0
      ? model.serviceTiers
      : (model.additionalSpeedTiers ?? []).map((id) => ({ id, name: id, description: "" }));
  const serviceTiers = new Map<string, (typeof listed)[number]>();
  for (const tier of listed) {
    const id = canonicalTier(tier.id);
    if (serviceTiers.has(id)) continue;
    serviceTiers.set(id, {
      id,
      name: id === CODEX_FAST_SERVICE_TIER ? "Fast" : tier.name,
      description: tier.description,
    });
  }
  return {
    ...model,
    serviceTiers: [...serviceTiers.values()],
    ...(model.defaultServiceTier
      ? { defaultServiceTier: canonicalTier(model.defaultServiceTier) }
      : {}),
  };
}

export const withoutBetterT3Daybreak = (
  models: ReadonlyArray<ServerProviderModel>,
): ReadonlyArray<ServerProviderModel> =>
  models.map((model) =>
    model.isCustom && model.capabilities?.optionDescriptors
      ? {
          ...model,
          capabilities: {
            ...model.capabilities,
            optionDescriptors: model.capabilities.optionDescriptors.filter(
              (descriptor) => descriptor.id !== "daybreak",
            ),
          },
        }
      : model,
  );
