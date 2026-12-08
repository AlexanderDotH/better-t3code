import { assert, describe, it } from "@effect/vitest";

import {
  T3_CODE_DEVICE_TOOL_INSTRUCTIONS,
  T3_CODE_DEVICE_TOOL_INSTRUCTIONS_WITH_TOOL_SEARCH,
  T3_CODE_ORCHESTRATION_INSTRUCTIONS,
  T3_CODE_VAULT_TOOL_INSTRUCTIONS,
  T3_CODE_VAULT_TOOL_INSTRUCTIONS_WITH_TOOL_SEARCH,
  t3AcpPromptWithInstructions,
  t3OrchestrationPrompt,
  t3OrchestrationSystemPrompt,
} from "./orchestrationInstructions.ts";

describe("T3 device instructions", () => {
  it("route device work through device_open and give Claude the line that loads the tools", () => {
    for (const intent of ["`device_list`", "`device_open`", "`agent-device`", "ssh", "`hostId`"]) {
      assert.include(T3_CODE_DEVICE_TOOL_INSTRUCTIONS, intent);
    }
    assert.notInclude(T3_CODE_DEVICE_TOOL_INSTRUCTIONS, "ToolSearch");
    const loadLine =
      " Load them with ToolSearch `select:mcp__t3-code__device_list,mcp__t3-code__device_open,mcp__t3-code__device_screenshot,mcp__t3-code__device_close`.";
    assert.include(T3_CODE_DEVICE_TOOL_INSTRUCTIONS_WITH_TOOL_SEARCH, loadLine);
    assert.equal(
      T3_CODE_DEVICE_TOOL_INSTRUCTIONS_WITH_TOOL_SEARCH.replace(loadLine, ""),
      T3_CODE_DEVICE_TOOL_INSTRUCTIONS,
    );
  });

  it("open the app before the returned command's snapshots, screenshots and input", () => {
    assert.include(
      T3_CODE_DEVICE_TOOL_INSTRUCTIONS,
      "its snapshots, screenshots and input need `open <app>` first,",
    );
  });

  it("keep the failure rule from taking over or closing a session another thread holds", () => {
    // agent-device's DEVICE_IN_USE advice is to rerun with the owner's --session or close it first.
    assert.include(
      T3_CODE_DEVICE_TOOL_INSTRUCTIONS,
      "follow its advice once, but never reuse or close another session; if it still fails,",
    );
  });

  it("reach OpenCode and Cursor only when the session holds device or vault access", () => {
    const none = { device: false, vault: false };
    const all = { device: true, vault: true };
    assert.include(t3OrchestrationSystemPrompt(true, all), T3_CODE_DEVICE_TOOL_INSTRUCTIONS);
    assert.include(t3OrchestrationSystemPrompt(true, all), T3_CODE_VAULT_TOOL_INSTRUCTIONS);
    assert.notInclude(t3OrchestrationSystemPrompt(true, none), "## T3 Code devices");
    assert.notInclude(t3OrchestrationSystemPrompt(true, none), "## T3 Code 1Password");
    assert.isUndefined(t3OrchestrationSystemPrompt(false, all));

    const firstRun = (tools: typeof none) =>
      t3OrchestrationPrompt({
        prompt: "Check the login screen.",
        hasT3Mcp: true,
        tools,
        orchestrationDelivered: false,
        delivered: none,
      });
    assert.include(firstRun(all), T3_CODE_DEVICE_TOOL_INSTRUCTIONS);
    assert.include(firstRun(all), T3_CODE_VAULT_TOOL_INSTRUCTIONS);
    assert.notInclude(firstRun(none), "## T3 Code devices");
    assert.notInclude(firstRun(none), "## T3 Code 1Password");

    const laterRun = (delivered: typeof none) =>
      t3OrchestrationPrompt({
        prompt: "Check the login screen.",
        hasT3Mcp: true,
        tools: all,
        orchestrationDelivered: true,
        delivered,
      });
    assert.include(laterRun(none), T3_CODE_DEVICE_TOOL_INSTRUCTIONS);
    assert.notInclude(laterRun(none), T3_CODE_ORCHESTRATION_INSTRUCTIONS.trim());
    const vaultOnly = laterRun({ device: true, vault: false });
    assert.include(vaultOnly, T3_CODE_VAULT_TOOL_INSTRUCTIONS);
    assert.notInclude(vaultOnly, "## T3 Code devices");
    assert.equal(laterRun(all), "Check the login screen.");
  });

  it("reach ACP agents again when device or vault access changes mid-thread", () => {
    const state = {
      interactionMode: "default",
      hasT3Mcp: true,
      hasDeviceTools: false,
      hasVaultTools: false,
    } as const;
    const withDevices = t3AcpPromptWithInstructions({
      prompt: "Check the login screen.",
      state: { ...state, hasDeviceTools: true },
      previousState: state,
    });
    assert.include(withDevices, T3_CODE_DEVICE_TOOL_INSTRUCTIONS);
    const withVault = t3AcpPromptWithInstructions({
      prompt: "Deploy to staging.",
      state: { ...state, hasVaultTools: true },
      previousState: state,
    });
    assert.include(withVault, T3_CODE_VAULT_TOOL_INSTRUCTIONS);
    assert.equal(
      t3AcpPromptWithInstructions({ prompt: "Again.", state, previousState: state }),
      "Again.",
    );
    assert.notInclude(t3AcpPromptWithInstructions({ prompt: "Hi.", state }), "## T3 Code devices");
    assert.notInclude(
      t3AcpPromptWithInstructions({ prompt: "Hi.", state }),
      "## T3 Code 1Password",
    );
  });
});

describe("T3 1Password instructions", () => {
  it("gather every credential with one prepare before the work, and give Claude the load line", () => {
    for (const intent of [
      "Before you start a task",
      '`action: "prepare"`',
      "before `request_secret`",
      "Prepare only what the task needs",
      "Scripts that read `op://` references get prepared items from T3 through `T3_VAULT_URL`",
    ]) {
      assert.include(T3_CODE_VAULT_TOOL_INSTRUCTIONS, intent);
    }
    assert.notInclude(T3_CODE_VAULT_TOOL_INSTRUCTIONS, "ToolSearch");
    const loadLine =
      " Load them with ToolSearch `select:mcp__t3-code__t3_vault_search,mcp__t3-code__t3_vault_use`.";
    assert.equal(
      T3_CODE_VAULT_TOOL_INSTRUCTIONS_WITH_TOOL_SEARCH.replace(loadLine, ""),
      T3_CODE_VAULT_TOOL_INSTRUCTIONS,
    );
  });
});
