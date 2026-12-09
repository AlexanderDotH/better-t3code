import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import {
  ExecutionEnvironmentCapabilities,
  ExecutionEnvironmentDescriptor,
  ServerSelfUpdateCapability,
} from "./environment.ts";

const decodeCapabilities = Schema.decodeUnknownSync(ExecutionEnvironmentCapabilities);
const decodeDescriptor = Schema.decodeUnknownSync(ExecutionEnvironmentDescriptor);
const decodeServerSelfUpdateCapability = Schema.decodeUnknownSync(ServerSelfUpdateCapability);

describe("ExecutionEnvironmentCapabilities", () => {
  it("decodes fork features and upstream pairing capabilities together", () => {
    const capabilities = {
      accessTokenRenewal: true,
      sessionKeyPairing: true,
      aiEndpointDiscovery: true,
      inlineMessageReplies: true,
    };
    expect(decodeCapabilities(capabilities)).toMatchObject(capabilities);
  });
  it("accepts container-managed server updates without treating them as self-update RPCs", () => {
    expect(decodeServerSelfUpdateCapability("container-managed")).toBe("container-managed");
  });
  it("leaves mid-chat provider switching unavailable for legacy descriptors", () => {
    expect(decodeCapabilities({ repositoryIdentity: true })).toEqual({
      repositoryIdentity: true,
    });
  });

  it("enables message replies only when the environment advertises support", () => {
    expect(decodeCapabilities({ repositoryIdentity: true }).messageReplies).toBeUndefined();
    expect(
      decodeCapabilities({ repositoryIdentity: true, messageReplies: false }).messageReplies,
    ).toBe(false);
    expect(
      decodeCapabilities({ repositoryIdentity: true, messageReplies: true }).messageReplies,
    ).toBe(true);
  });

  it("accepts an advertised mid-chat provider switching capability", () => {
    expect(
      decodeCapabilities({
        repositoryIdentity: true,
        midChatProviderSwitching: true,
      }).midChatProviderSwitching,
    ).toBe(true);
  });

  it("treats an absent Git workbench capability as unsupported", () => {
    const legacy = decodeCapabilities({ repositoryIdentity: true });
    const current = decodeCapabilities({ repositoryIdentity: true, gitWorkbenchVersion: 1 });

    expect(legacy.gitWorkbenchVersion).toBeUndefined();
    expect(current.gitWorkbenchVersion).toBe(1);
  });

  it("keeps the MCP workspace capability optional for legacy servers", () => {
    const legacy = decodeCapabilities({ repositoryIdentity: true });
    const current = decodeCapabilities({ repositoryIdentity: true, mcpWorkspaceVersion: 1 });

    expect(legacy.mcpWorkspaceVersion).toBeUndefined();
    expect(current.mcpWorkspaceVersion).toBe(1);
    expect(() =>
      decodeCapabilities({ repositoryIdentity: true, mcpWorkspaceVersion: 0 }),
    ).toThrow();
  });

  it("keeps extended agent workflows optional for legacy servers", () => {
    const legacy = decodeCapabilities({ repositoryIdentity: true });
    const current = decodeCapabilities({ repositoryIdentity: true, agentWorkflowVersion: 1 });

    expect(legacy.agentWorkflowVersion).toBeUndefined();
    expect(current.agentWorkflowVersion).toBe(1);
    expect(() =>
      decodeCapabilities({ repositoryIdentity: true, agentWorkflowVersion: 0 }),
    ).toThrow();
  });

  it("keeps environment and project settings optional under version skew", () => {
    const legacy = decodeCapabilities({ repositoryIdentity: true });
    const previewSyncServer = decodeCapabilities({
      repositoryIdentity: true,
      environmentSettingsVersion: 2,
      projectSettingsVersion: 1,
    });
    const current = decodeCapabilities({
      repositoryIdentity: true,
      environmentSettingsVersion: 3,
      projectSettingsVersion: 1,
    });
    const interfaceLanguageSyncServer = decodeCapabilities({
      repositoryIdentity: true,
      environmentSettingsVersion: 4,
      projectSettingsVersion: 1,
    });

    expect(legacy.environmentSettingsVersion).toBeUndefined();
    expect(legacy.projectSettingsVersion).toBeUndefined();
    expect(previewSyncServer.environmentSettingsVersion).toBe(2);
    expect(current.environmentSettingsVersion).toBe(3);
    expect(interfaceLanguageSyncServer.environmentSettingsVersion).toBe(4);
    expect(current.projectSettingsVersion).toBe(1);
  });

  it("keeps harness chat sync optional for older environments", () => {
    const legacy = decodeCapabilities({ repositoryIdentity: true });
    const current = decodeCapabilities({
      repositoryIdentity: true,
      harnessChatSyncVersion: 1,
    });

    expect(legacy.harnessChatSyncVersion).toBeUndefined();
    expect(current.harnessChatSyncVersion).toBe(1);
    expect(() =>
      decodeCapabilities({ repositoryIdentity: true, harnessChatSyncVersion: 0 }),
    ).toThrow();
  });

  it("keeps Knowledge Graph optional and versioned under mixed clients", () => {
    const legacy = decodeCapabilities({ repositoryIdentity: true });
    const current = decodeCapabilities({
      repositoryIdentity: true,
      knowledgeGraphVersion: 1,
    });

    expect(legacy.knowledgeGraphVersion).toBeUndefined();
    expect(current.knowledgeGraphVersion).toBe(1);
    expect(() =>
      decodeCapabilities({ repositoryIdentity: true, knowledgeGraphVersion: 0 }),
    ).toThrow();
  });

  it("distinguishes project indexing from optional environment defaults support", () => {
    const legacy = decodeCapabilities({ repositoryIdentity: true, projectIndexingVersion: 1 });
    expect(legacy.projectIndexingVersion).toBe(1);
    expect(legacy.projectIndexingDefaultsVersion).toBeUndefined();
    expect(
      decodeCapabilities({
        repositoryIdentity: true,
        projectIndexingVersion: 1,
        projectIndexingDefaultsVersion: 1,
      }).projectIndexingDefaultsVersion,
    ).toBe(1);
    expect(() =>
      decodeCapabilities({ repositoryIdentity: true, projectIndexingDefaultsVersion: 0 }),
    ).toThrow();
  });

  it("keeps decision models unavailable until a server advertises the versioned contract", () => {
    const legacy = decodeCapabilities({ repositoryIdentity: true });
    const current = decodeCapabilities({
      repositoryIdentity: true,
      decisionModelsVersion: 1,
    });

    expect(legacy.decisionModelsVersion).toBeUndefined();
    expect(current.decisionModelsVersion).toBe(1);
    expect(() =>
      decodeCapabilities({ repositoryIdentity: true, decisionModelsVersion: 0 }),
    ).toThrow();
  });

  it("keeps resource diagnostics optional and versioned under mixed clients", () => {
    const legacy = decodeCapabilities({ repositoryIdentity: true });
    const current = decodeCapabilities({
      repositoryIdentity: true,
      resourceDiagnosticsVersion: 1,
    });

    expect(legacy.resourceDiagnosticsVersion).toBeUndefined();
    expect(current.resourceDiagnosticsVersion).toBe(1);
    expect(() =>
      decodeCapabilities({ repositoryIdentity: true, resourceDiagnosticsVersion: 0 }),
    ).toThrow();
  });

  it("keeps resource protection optional and distinct from diagnostics", () => {
    const legacy = decodeCapabilities({ repositoryIdentity: true });
    const current = decodeCapabilities({
      repositoryIdentity: true,
      resourceDiagnosticsVersion: 1,
      resourceProtectionVersion: 1,
    });

    expect(legacy.resourceProtectionVersion).toBeUndefined();
    expect(current.resourceProtectionVersion).toBe(1);
    expect(current.resourceDiagnosticsVersion).toBe(1);
    expect(() =>
      decodeCapabilities({ repositoryIdentity: true, resourceProtectionVersion: 0 }),
    ).toThrow();
  });

  it("keeps thread forking optional for older environments", () => {
    const legacy = decodeCapabilities({ repositoryIdentity: true });
    const current = decodeCapabilities({
      repositoryIdentity: true,
      threadForking: true,
    });

    expect(legacy.threadForking).toBeUndefined();
    expect(current.threadForking).toBe(true);
  });

  it("keeps interrupted-turn retry optional for older environments", () => {
    const legacy = decodeCapabilities({ repositoryIdentity: true });
    const current = decodeCapabilities({
      repositoryIdentity: true,
      interruptedTurnRetry: true,
    });

    expect(legacy.interruptedTurnRetry).toBeUndefined();
    expect(current.interruptedTurnRetry).toBe(true);
  });
});

const descriptor = {
  environmentId: "environment-1",
  label: "Local",
  platform: { os: "darwin", arch: "arm64" },
  serverVersion: "0.0.32",
  capabilities: { repositoryIdentity: true },
} as const;

describe("ExecutionEnvironmentDescriptor", () => {
  it("decodes old, recognized and future manual installation descriptors", () => {
    expect(decodeDescriptor(descriptor).capabilities.serverInstallation).toBeUndefined();
    for (const installation of [
      { kind: "npx" },
      { kind: "npm-global", prefix: "/opt/node" },
      { kind: "t3-launcher", launcher: "/opt/bin/t3", baseDir: "/data/t3" },
    ]) {
      expect(
        decodeDescriptor({
          ...descriptor,
          capabilities: { ...descriptor.capabilities, serverInstallation: installation },
        }).capabilities.serverInstallation,
      ).toEqual(installation);
    }
    const spaced = { kind: "t3-launcher", launcher: "/opt/bin/t3 ", baseDir: " /data/t3 " };
    expect(
      decodeDescriptor({
        ...descriptor,
        capabilities: { ...descriptor.capabilities, serverInstallation: spaced },
      }).capabilities.serverInstallation,
    ).toEqual(spaced);
    for (const installation of [
      { kind: "future-manager" },
      { kind: "npm-global" },
      { kind: "t3-launcher", launcher: "t3" },
    ]) {
      expect(
        decodeDescriptor({
          ...descriptor,
          capabilities: { ...descriptor.capabilities, serverInstallation: installation },
        }).capabilities.serverInstallation,
      ).toBeUndefined();
    }
  });
});
