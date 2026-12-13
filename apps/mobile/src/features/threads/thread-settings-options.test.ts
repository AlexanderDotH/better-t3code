import {
  getTraitSelectChange,
  getPromptControlledTraits,
} from "@t3tools/client-runtime/model-traits";
import {
  ProviderInstanceId,
  ProviderDriverKind,
  T3_AUTO_REASONING_OPTION_ID,
  type ProviderOptionDescriptor,
  type RuntimeMode,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  applyProviderOptionSelection,
  resolveProviderOptionDescriptors,
  withImplicitFastModeSelection,
} from "../../lib/providerOptions";
import {
  RUNTIME_MODE_CHOICES,
  threadReasoningChoices,
  applyThreadOptionChoice,
  runtimeModeChoicesForBoth,
} from "./thread-settings-options";

const effortDescriptor: Extract<ProviderOptionDescriptor, { type: "select" }> = {
  id: "effort",
  label: "Reasoning",
  type: "select",
  options: [
    { id: "low", label: "Low" },
    { id: "medium", label: "Medium", isDefault: true },
    { id: "high", label: "High" },
    { id: "ultrathink", label: "Ultrathink" },
    { id: "ultracode", label: "Ultracode" },
  ],
  currentValue: "high",
  promptInjectedValues: ["ultrathink"],
};

describe("runtime choices while a model is staged", () => {
  it("offers only modes the applied model also takes, with its reasons", () => {
    const choice = (mode: RuntimeMode, disabledReason?: string) => ({
      ...RUNTIME_MODE_CHOICES.find((entry) => entry.mode === mode)!,
      ...(disabledReason === undefined ? {} : { disabledReason }),
    });
    const staged = [choice("approval-required"), choice("auto"), choice("full-access")];
    const applied = [choice("approval-required"), choice("full-access", "Capped by policy")];

    expect(runtimeModeChoicesForBoth(staged, applied)).toEqual([
      choice("approval-required"),
      choice("full-access", "Capped by policy"),
    ]);
  });

  it("adds Auto only to the Codex reasoning-effort picker", () => {
    const reasoningEffort = { ...effortDescriptor, id: "reasoningEffort" };
    expect(threadReasoningChoices(ProviderDriverKind.make("codex"), reasoningEffort)[0]).toEqual({
      id: T3_AUTO_REASONING_OPTION_ID,
      label: "Auto",
      description: "Sets reasoning level based on your prompt input.",
    });
    expect(
      threadReasoningChoices(ProviderDriverKind.make("claudeAgent"), reasoningEffort).map(
        ({ id }) => id,
      ),
    ).not.toContain(T3_AUTO_REASONING_OPTION_ID);
    expect(
      threadReasoningChoices(ProviderDriverKind.make("codex"), effortDescriptor).map(
        ({ id }) => id,
      ),
    ).not.toContain(T3_AUTO_REASONING_OPTION_ID);
    expect(
      threadReasoningChoices(ProviderDriverKind.make("codex"), {
        ...reasoningEffort,
        options: [],
      }),
    ).toEqual([]);
  });

  it("preserves the concrete fallback for Auto and clears Auto for a manual choice", () => {
    const descriptor = { ...effortDescriptor, id: "reasoningEffort" };
    const manual = {
      instanceId: ProviderInstanceId.make("codex"),
      model: "gpt-5.6-sol",
      options: [{ id: "reasoningEffort", value: "high" }],
    } as const;
    const automatic = applyThreadOptionChoice({
      selection: manual,
      descriptors: [descriptor],
      id: "reasoningEffort",
      value: T3_AUTO_REASONING_OPTION_ID,
    });

    expect(automatic?.options).toEqual([
      { id: "reasoningEffort", value: "high" },
      { id: T3_AUTO_REASONING_OPTION_ID, value: true },
    ]);
    expect(
      applyThreadOptionChoice({
        selection: automatic!,
        descriptors: [descriptor],
        id: "reasoningEffort",
        value: "medium",
      })?.options,
    ).toEqual([{ id: "reasoningEffort", value: "medium" }]);
  });
});

describe("fast mode switch", () => {
  // regression: #29729 Cursor reports Fast on by default, but its picker shows an unset fastMode as off
  it("shows an unset fast mode as off, saves it as off and turns it on when toggled", () => {
    const capabilities = {
      optionDescriptors: [
        { id: "fastMode", label: "Fast", type: "boolean", currentValue: true } as const,
      ],
    };
    const selection = { instanceId: ProviderInstanceId.make("cursor"), model: "composer-2.5" };
    const descriptors = resolveProviderOptionDescriptors({ capabilities, selections: undefined });
    const shown = descriptors.find((descriptor) => descriptor.id === "fastMode")?.currentValue;

    expect({
      shown,
      saved: withImplicitFastModeSelection(selection, [
        { instanceId: selection.instanceId, models: [{ slug: selection.model, capabilities }] },
      ]).options,
      afterToggle: applyProviderOptionSelection(descriptors, { id: "fastMode", value: !shown }),
    }).toEqual({
      shown: false,
      saved: [{ id: "fastMode", value: false }],
      afterToggle: [{ id: "fastMode", value: true }],
    });
  });
});

describe("prompt-controlled reasoning", () => {
  it("removes the prefix when choosing a regular effort and saves Ultracode as an option", () => {
    const descriptors = [effortDescriptor];
    const prompt = "Ultrathink:\nsolve it";
    expect(
      getTraitSelectChange(
        { ...getPromptControlledTraits(descriptors, prompt), descriptors },
        effortDescriptor,
        prompt,
        "ultracode",
      ),
    ).toEqual({ prompt: "solve it", modelOptions: [{ id: "effort", value: "ultracode" }] });
  });
});
