import { describe, expect, it } from "vite-plus/test";

import { dependencyNameFromSpecifier } from "./SourceAnalysis.ts";

describe("dependencyNameFromSpecifier", () => {
  it("keeps dependency labels non-empty for supported and path-like specifiers", () => {
    expect(dependencyNameFromSpecifier("@effect/platform-node/NodeFileSystem")).toBe(
      "@effect/platform-node",
    );
    expect(dependencyNameFromSpecifier("node:fs/promises")).toBe("node");
    expect(dependencyNameFromSpecifier("/workspace/src/main.ts")).toBe("workspace");
    expect(dependencyNameFromSpecifier("/")).toBe("unknown");
  });
});
