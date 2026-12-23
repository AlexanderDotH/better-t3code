import { assert, it } from "@effect/vitest";

import { mapCodexModelCapabilities } from "../../provider/CodexProvider.ts";

it("canonicalizes the legacy fast catalog tier to priority", () => {
  const capabilities = mapCodexModelCapabilities({
    additionalSpeedTiers: ["fast"],
    defaultReasoningEffort: "medium",
    defaultServiceTier: "fast",
    description: "Legacy catalog model",
    displayName: "GPT Legacy",
    hidden: false,
    id: "gpt-legacy",
    isDefault: false,
    model: "gpt-legacy",
    serviceTiers: [],
    supportedReasoningEfforts: [],
  });

  assert.deepStrictEqual(capabilities.optionDescriptors, [
    {
      id: "serviceTier",
      label: "Service Tier",
      type: "select",
      options: [
        { id: "default", label: "Standard" },
        { id: "priority", label: "Fast", isDefault: true },
      ],
      currentValue: "priority",
    },
  ]);
});
