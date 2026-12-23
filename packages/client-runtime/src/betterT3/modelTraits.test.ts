import { describe, expect, it } from "vite-plus/test";

import { resolveEffortGlyph } from "../modelTraits.ts";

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
