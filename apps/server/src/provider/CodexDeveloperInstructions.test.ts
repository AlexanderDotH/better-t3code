import * as NodeAssert from "node:assert/strict";
import { describe, it } from "vite-plus/test";

import {
  buildCodexAdditionalContext,
  CODEX_ADDITIONAL_CONTEXT_VALUE_MAX_BYTES,
} from "./CodexDeveloperInstructions.ts";

describe("buildCodexAdditionalContext", () => {
  describe.each([
    { model: "custom-model", modelName: "Custom 🦊 Model", reasoningEffort: "xhigh" },
  ])("with runtime $model", (runtime) => {
    it.each([
      { browser: true, device: true },
      { browser: true, device: true, vault: true },
    ])("keeps every entry within Codex's per-entry cap with tools %j", (availability) => {
      const context = buildCodexAdditionalContext(runtime, availability);

      for (const [key, entry] of Object.entries(context)) {
        // Codex counts ceil(UTF-8 bytes / 4) tokens, excluding keys and wrappers.
        const bytes = Buffer.byteLength(entry.value, "utf8");
        const limit = CODEX_ADDITIONAL_CONTEXT_VALUE_MAX_BYTES;
        NodeAssert.ok(
          bytes <= limit,
          `${key}: ${bytes} UTF-8 bytes exceeds Codex's ${limit}-byte per-entry cap by ${bytes - limit} bytes; split the instructions into separate entries to avoid silent truncation`,
        );
      }
    });
  });
});

it("advertises the Vault only for sessions that grant it, and clears Deep Plan context in Chat", () => {
  const selected = buildCodexAdditionalContext(
    { model: "test-model" },
    { browser: false, device: false, vault: true, deepPlan: { phase: "planning" } },
  );
  const safe = buildCodexAdditionalContext(
    { model: "test-model" },
    { browser: false, device: false, deepPlan: { phase: "planning" } },
    "chat",
  );
  const texts = (entries: typeof selected) =>
    Object.values(entries)
      .map((entry) => entry.value)
      .join("\n");
  NodeAssert.ok(texts(selected).includes("t3_vault_search"));
  NodeAssert.ok(texts(selected).includes("Deep Plan planner"));
  NodeAssert.ok(!texts(safe).includes("t3_vault_search"));
  NodeAssert.ok(!texts(safe).includes("You are the Deep Plan planner"));
});
