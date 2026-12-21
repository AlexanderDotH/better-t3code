import { DEFAULT_SERVER_SETTINGS, ProviderDriverKind } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  deriveMcpProviderTabs,
  mcpInstallationTargets,
  runtimeStatePresentation,
} from "./providerPresentation";

describe("deriveMcpProviderTabs", () => {
  it("disambiguates duplicate account names without changing unique labels", () => {
    const tabs = deriveMcpProviderTabs([
      {
        instanceId: "claude_personal",
        driver: "claudeAgent",
        displayName: "Claude",
        enabled: true,
        installed: true,
        accentColor: "#7c3aed",
        status: "ready",
        auth: { email: "alex@example.test" },
      },
      {
        instanceId: "claude_work",
        driver: "claudeAgent",
        displayName: "Claude",
        enabled: true,
        installed: true,
      },
      {
        instanceId: "codex",
        driver: "codex",
        displayName: "Codex",
        enabled: true,
        installed: true,
      },
    ]);

    expect(tabs.map((tab) => tab.label)).toEqual([
      "Claude · claude_personal",
      "Claude · claude_work",
      "Codex",
    ]);
    expect(tabs[0]).toMatchObject({
      accentColor: "#7c3aed",
      disabled: false,
      tooltip: "Claude · Claude · claude_personal",
      statusLabel: "Ready",
      statusTone: "success",
      account: "alex@example.test",
      supportsUserMcp: true,
    });
  });

  it("keeps enabled unavailable instances visible and omits disabled instances", () => {
    const tabs = deriveMcpProviderTabs([
      {
        instanceId: "future",
        driver: "futureDriver",
        enabled: true,
        installed: false,
        availability: "unavailable",
      },
      { instanceId: "codex", driver: "codex", enabled: false, installed: true },
    ]);

    expect(tabs).toHaveLength(1);
    expect(tabs[0]).toMatchObject({
      label: "futureDriver",
      disabled: true,
      statusLabel: "Unavailable",
      statusTone: "neutral",
    });
  });

  it("follows current Settings when provider snapshots lag behind toggles or deletions", () => {
    const providers = [
      { instanceId: "codex", driver: "codex", enabled: true, installed: true },
      { instanceId: "work", driver: "codex", enabled: false, installed: true },
      { instanceId: "deleted", driver: "codex", enabled: true, installed: true },
    ];
    const settings = {
      ...DEFAULT_SERVER_SETTINGS,
      providers: {
        ...DEFAULT_SERVER_SETTINGS.providers,
        codex: { ...DEFAULT_SERVER_SETTINGS.providers.codex, enabled: false },
      },
      providerInstances: {
        work: { driver: ProviderDriverKind.make("codex"), enabled: true, config: {} },
      },
    };
    expect(
      deriveMcpProviderTabs(providers, settings).map((provider) => provider.instanceId),
    ).toEqual(["work"]);
    expect(deriveMcpProviderTabs(providers, { ...settings, providerInstances: {} })).toEqual([]);
  });

  it("uses server-reported MCP capability instead of inferring support from driver names", () => {
    const tabs = deriveMcpProviderTabs([
      {
        instanceId: "grok",
        driver: "grok",
        enabled: true,
        installed: true,
        mcpCapability: "nativeConfig",
      },
      {
        instanceId: "fork",
        driver: "customFork",
        enabled: true,
        installed: true,
        mcpCapability: "unsupported",
      },
    ]);

    expect(mcpInstallationTargets(tabs)).toEqual([tabs[0]]);
    expect(tabs[0]?.supportsUserMcp).toBe(true);
    expect(tabs[1]?.supportsUserMcp).toBe(false);
  });
});

describe("runtimeStatePresentation", () => {
  it("distinguishes authentication from generic runtime failures", () => {
    expect(runtimeStatePresentation("auth-required")).toMatchObject({
      label: "Authorization required",
      tone: "warning",
    });
    expect(runtimeStatePresentation("failed")).toMatchObject({
      label: "Failed",
      tone: "danger",
    });
  });

  it("never presents unsupported or unknown telemetry as healthy", () => {
    expect(runtimeStatePresentation("unsupported").tone).toBe("neutral");
    expect(runtimeStatePresentation("unknown").tone).toBe("neutral");
  });
});
