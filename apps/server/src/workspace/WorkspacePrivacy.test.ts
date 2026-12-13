import { describe, expect, it } from "vite-plus/test";

import { isPrivateProjectPath } from "./WorkspacePrivacy.ts";

describe("isPrivateProjectPath", () => {
  it("matches .t3 at any depth and with Windows separators", () => {
    expect(isPrivateProjectPath(".t3/MEMORY.md")).toBe(true);
    expect(isPrivateProjectPath("module/.T3/state.json")).toBe(true);
    expect(isPrivateProjectPath("module\\.t3\\MEMORY.md")).toBe(true);
    expect(isPrivateProjectPath("src/t3/index.ts")).toBe(false);
    expect(isPrivateProjectPath("src/.t3rc")).toBe(false);
  });
});
