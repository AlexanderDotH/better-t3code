import type { ProviderOptionDescriptor } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  buildTraitsTriggerDisplay,
  getDescriptorStringValue,
  resolveEffortGlyph,
} from "./modelTraits.ts";

describe("buildTraitsTriggerDisplay", () => {
  it.each([
    { currentValue: undefined, defaultValue: undefined, value: null, label: "Thinking" },
    { currentValue: undefined, defaultValue: "high", value: "high", label: "High" },
    { currentValue: "low", defaultValue: undefined, value: "low", label: "Low" },
    { currentValue: "max", defaultValue: "high", value: "max", label: "Max" },
    { id: "effort", currentValue: undefined, defaultValue: undefined, value: null, label: "" },
  ])("labels Pi thinking without inventing a selection: $label ($value)", (input) => {
    const descriptor: Extract<ProviderOptionDescriptor, { type: "select" }> = {
      id: input.id ?? "thinking",
      label: "Thinking",
      type: "select",
      options: ["low", "high", "max"].map((id) => ({
        id,
        label: id[0]!.toUpperCase() + id.slice(1),
        ...(id === input.defaultValue ? { isDefault: true } : {}),
      })),
      ...(input.currentValue ? { currentValue: input.currentValue } : {}),
    };

    expect(
      buildTraitsTriggerDisplay({
        descriptors: [descriptor],
        primarySelectDescriptorId: descriptor.id,
        ultrathinkPromptControlled: false,
      }).label,
    ).toBe(input.label);
    expect(getDescriptorStringValue(descriptor)).toBe(input.value);
  });
});

describe("resolveEffortGlyph", () => {
  it("uses the same ascending scale for descending ACP descriptors, retaining named levels", () => {
    const descriptor = {
      id: "effort",
      label: "Reasoning",
      type: "select" as const,
      options: ["ultra", "default", "high", "medium", "low", "off"].map((id) => ({
        id,
        label: id[0]!.toUpperCase() + id.slice(1),
      })),
    };
    expect(resolveEffortGlyph(descriptor, "off")).toEqual({
      count: 3,
      filled: 0,
      special: null,
      label: "Off",
    });
    expect(resolveEffortGlyph(descriptor, "medium")).toEqual({
      count: 3,
      filled: 2,
      special: null,
      label: "Medium",
    });
    expect(resolveEffortGlyph(descriptor, "ultra")).toEqual({
      count: 3,
      filled: 3,
      special: "Ultra",
      label: "Ultra",
    });
    expect(resolveEffortGlyph(descriptor, "default")?.special).toBe("Default");
  });
});
