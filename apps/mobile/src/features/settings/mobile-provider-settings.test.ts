import { ProviderDriverKind, ProviderInstanceId, type ServerProvider } from "@t3tools/contracts";
import { deriveProviderSettingsFields } from "@t3tools/client-runtime/providerSettingsForm";
import { describe, expect, it } from "vite-plus/test";

import {
  mobileProviderCatalogModels,
  mobileProviderSettingsDefinition,
  isMobileProviderConfigValid,
  parseMobileNumberDraft,
} from "./mobile-provider-settings";

function provider(models: ServerProvider["models"]): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make("openrouter"),
    driver: ProviderDriverKind.make("openrouter"),
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: "2026-08-25T00:00:00.000Z",
    models,
    slashCommands: [],
    skills: [],
  };
}

describe("mobile provider settings", () => {
  it("maps supported native providers to their annotated schemas", () => {
    expect(mobileProviderSettingsDefinition(ProviderDriverKind.make("openrouter"))).not.toBeNull();
    expect(mobileProviderSettingsDefinition(ProviderDriverKind.make("custom"))).toBeNull();
    for (const [driver, expected] of Object.entries({
      codex: ["binaryPath", "homePath", "shadowHomePath", "launchArgs"],
      claudeAgent: ["binaryPath", "homePath", "autoCompactWindow", "idleCompaction", "launchArgs"],
      cursor: ["binaryPath", "apiEndpoint"],
      opencode: ["binaryPath", "serverUrl", "serverPassword"],
      antigravity: ["authMethod", "binaryPath"],
      acpRegistry: ["source", "agentId", "commandPath", "authMethodId"],
      pi: ["binaryPath", "launchArgs"],
      muse: ["binaryPath"],
      fx: ["binaryPath"],
    })) {
      const definition = mobileProviderSettingsDefinition(ProviderDriverKind.make(driver));
      expect(definition, driver).not.toBeNull();
      const keys = deriveProviderSettingsFields(definition!, { value: {} }).map(
        (field) => field.key,
      );
      expect(keys, driver).toEqual(expect.arrayContaining(expected));
    }
    for (const driver of ["openaiCompatible", "lmstudio"]) {
      const definition = mobileProviderSettingsDefinition(ProviderDriverKind.make(driver));
      expect(definition).not.toBeNull();
      const fields = deriveProviderSettingsFields(definition!, { value: {}, models: [] });
      expect(fields.find((field) => field.key === "defaultModel")).toMatchObject({
        control: "select",
        allowCustomValue: true,
        disabled: false,
      });
      expect(fields.map((field) => field.key)).toEqual([
        "baseUrl",
        "protocol",
        "defaultModel",
        "customModels",
      ]);
    }
  });

  it("exposes Antigravity credentials only for the selected auth method", () => {
    const definition = mobileProviderSettingsDefinition(ProviderDriverKind.make("antigravity"))!;
    const authFields = (authMethod: string) =>
      deriveProviderSettingsFields(definition, { value: { authMethod } }).map((field) => field.key);
    expect(authFields("oauth-personal")).toEqual(["authMethod", "binaryPath"]);
    expect(authFields("oauth-business")).toEqual([
      "authMethod",
      "gcpProject",
      "gcpLocation",
      "binaryPath",
    ]);
    expect(authFields("gemini-api-key")).toEqual(["authMethod", "apiKey", "binaryPath"]);
    expect(authFields("agent-platform")).toEqual([
      "authMethod",
      "apiKey",
      "gcpProject",
      "gcpLocation",
      "binaryPath",
    ]);
  });

  it("keeps model-backed fields disabled until a catalog is present", () => {
    expect(mobileProviderCatalogModels(provider([]))).toBeUndefined();
    expect(
      mobileProviderCatalogModels(
        provider([
          {
            slug: "anthropic/claude-sonnet",
            name: "Claude Sonnet",
            isCustom: false,
            isDefault: true,
            capabilities: {},
          },
          {
            slug: "openai/no-tools",
            name: "No tools",
            isCustom: false,
            isSelectable: false,
            unavailableReason: "No tool support",
            capabilities: {},
          },
        ]),
      ),
    ).toEqual([
      { slug: "anthropic/claude-sonnet", name: "Claude Sonnet" },
      { slug: "openai/no-tools", name: "No tools", isSelectable: false },
    ]);
  });

  it("accepts blank optional numbers and rejects invalid or out-of-range drafts", () => {
    expect(parseMobileNumberDraft("", { min: 0 })).toEqual({ valid: true, value: undefined });
    expect(parseMobileNumberDraft("1.25", { min: 0, max: 2 })).toEqual({
      valid: true,
      value: 1.25,
    });
    expect(parseMobileNumberDraft("nope", { min: 0 })).toEqual({ valid: false });
    expect(parseMobileNumberDraft("-1", { min: 0 })).toEqual({ valid: false });
    expect(
      isMobileProviderConfigValid(ProviderDriverKind.make("claudeAgent"), {
        autoCompactWindow: "50000",
      }),
    ).toBe(false);
    expect(
      isMobileProviderConfigValid(ProviderDriverKind.make("claudeAgent"), {
        autoCompactWindow: "300000",
        idleCompaction: "default",
      }),
    ).toBe(true);
    expect(
      isMobileProviderConfigValid(ProviderDriverKind.make("acpRegistry"), {
        source: "local",
        commandArgs: ["", "--flag", "value with spaces", "--flag"],
        customModels: [
          {
            slug: "custom",
            name: "Custom",
            capabilities: { optionDescriptors: [{ id: "fast", label: "Fast", type: "boolean" }] },
          },
        ],
      }),
    ).toBe(true);
  });
});
