import {
  DEFAULT_SERVER_SETTINGS,
  McpServerDefinition,
  McpServerId,
  McpStdioServerDefinition,
  ProjectId,
  ProviderInstanceId,
  type ServerProvider,
  type ServerSettings,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { listAgentTools, resolveAgentTools } from "./resolveAgentTools.ts";

const projectId = ProjectId.make("project-a");
const claude = ProviderInstanceId.make("claudeAgent");
const codex = ProviderInstanceId.make("codex");

const skill = (name: string, enabled = true) => ({ name, path: `/skills/${name}`, enabled });
const provider = (
  instanceId: ProviderInstanceId,
  skills: ReturnType<typeof skill>[],
): ServerProvider => ({ instanceId, skills }) as unknown as ServerProvider;

const settings = {
  ...DEFAULT_SERVER_SETTINGS,
  mcpServers: {
    github: {
      enabled: false,
      transport: { type: "http", url: "https://api.example.com/mcp", headers: [] },
    },
    docs: {
      enabled: true,
      transport: { type: "stdio", command: "node", args: ["docs.mjs"], env: [] },
    },
  },
  disabledSkills: ["grill-me"],
  projectSettingsOverrides: {
    [projectId]: {
      mcpServers: {
        tracker: {
          enabled: true,
          transport: { type: "stdio", command: "tracker-mcp", args: [], env: [] },
        },
      },
    },
  },
} satisfies ServerSettings;

describe("listAgentTools", () => {
  it("shows the thread's switches next to what settings give", () => {
    const overrides = { mcpServers: { github: true, docs: false }, skills: { "grill-me": true } };
    const listed = listAgentTools({
      settings,
      projectId,
      overrides,
      providers: [
        provider(claude, [skill("grill-me"), skill("Review"), skill("off-in-provider", false)]),
        provider(codex, [skill("review")]),
      ],
    });

    expect(listed.mcpServers).toEqual([
      {
        name: "docs",
        summary: "node docs.mjs",
        definedBy: "settings",
        settingsEnabled: true,
        enabled: false,
      },
      {
        name: "github",
        summary: "https://api.example.com/mcp",
        definedBy: "settings",
        settingsEnabled: false,
        enabled: true,
      },
      {
        name: "tracker",
        summary: "tracker-mcp",
        definedBy: "project",
        settingsEnabled: true,
        enabled: true,
      },
    ]);
    // Skills are one row per name across providers; one a provider turned off is not offered.
    expect(listed.skills).toEqual([
      { name: "grill-me", providers: [claude], settingsEnabled: false, enabled: true },
      { name: "Review", providers: [claude, codex], settingsEnabled: true, enabled: true },
    ]);
    // Sessions get the same answer the list shows.
    const tools = resolveAgentTools(settings, projectId, overrides);
    expect(tools.servers.map((server) => server.name)).toEqual(["github", "tracker"]);
    expect(tools.disabledServers).toEqual(["docs"]);
    const off = resolveAgentTools(
      { ...DEFAULT_SERVER_SETTINGS, mcpServers: { github: settings.mcpServers.github } },
      null,
    );
    expect(off.disabledServers).toEqual(["github"]);
    expect(off.fingerprint).not.toBe(resolveAgentTools(DEFAULT_SERVER_SETTINGS, null).fingerprint);
  });
});

it("keeps the session and thread list scoped to an instance even when the thread enables a restricted server", () => {
  const personal = ProviderInstanceId.make("codex-personal");
  const routed = { ...settings, mcpServerProviders: { github: [codex] } };
  const overrides = { mcpServers: { github: true } };
  for (const providerInstanceId of [codex, personal]) {
    const tools = resolveAgentTools(routed, projectId, overrides, { providerInstanceId });
    const listed = listAgentTools({
      settings: routed,
      projectId,
      overrides,
      providerInstanceId,
      providers: [],
    });
    const names =
      providerInstanceId === codex ? ["docs", "github", "tracker"] : ["docs", "tracker"];
    expect(tools.servers.map(({ name }) => name)).toEqual(names);
    expect(listed.mcpServers.map(({ name }) => name)).toEqual(names);
  }
  expect(
    resolveAgentTools(routed, projectId, overrides, { providerInstanceId: personal }).fingerprint,
  ).toBe(
    resolveAgentTools(settings, projectId, undefined, { providerInstanceId: personal }).fingerprint,
  );
});

it("substitutes an account copy only in its own sessions and falls back when disabled", () => {
  for (const enabled of [true, false]) {
    const scoped = {
      ...settings,
      mcpServers: {
        docs: settings.mcpServers.docs,
        "docs-2": { ...settings.mcpServers.docs, enabled, overrideOf: "docs" },
      },
      mcpServerProviders: { "docs-2": [codex] },
    };
    for (const providerInstanceId of [codex, claude]) {
      const expected = providerInstanceId === codex && enabled ? "docs-2" : "docs";
      expect(
        resolveAgentTools(scoped, null, undefined, { providerInstanceId }).servers.map(
          (s) => s.name,
        ),
      ).toEqual([expected]);
      const list = listAgentTools({
        settings: scoped,
        projectId: null,
        overrides: undefined,
        providers: [],
        providerInstanceId,
      });
      expect(list.mcpServers.filter((s) => s.enabled).map((s) => s.name)).toEqual([expected]);
    }
  }
});

it("exposes legacy servers only to their configured project and provider without overriding an upstream setting", () => {
  const legacy = (name: string) =>
    McpStdioServerDefinition.make({
      id: McpServerId.make(name),
      name,
      scope: "project",
      projectCwd: "/workspace/project-a",
      enabled: true,
      providerRouting: { mode: "selected", instanceIds: [codex] },
      transport: "stdio",
      command: "node",
      args: ["legacy.mjs"],
      env: {},
    });
  const legacySse = McpServerDefinition.make({
    id: McpServerId.make("legacy-sse"),
    name: "legacy-sse",
    scope: "project",
    projectCwd: "/workspace/project-a",
    enabled: true,
    providerRouting: { mode: "selected", instanceIds: [codex] },
    transport: "sse",
    url: "https://example.test/sse",
    headers: { Authorization: { value: "fixture-token", sensitive: true } },
  });
  const withCwd = McpStdioServerDefinition.make({ ...legacy("legacy-cwd"), cwd: "/fixtures/mcp" });
  // Store and editor installs keep a display name, which is not a valid upstream server name.
  const displayNamed = McpStdioServerDefinition.make({ ...legacy("context7"), name: "Context7" });
  const configured: ServerSettings = {
    ...settings,
    mcp: { servers: [legacy("legacy"), legacy("github"), legacySse, withCwd, displayNamed] },
  };
  const context = { providerInstanceId: codex, projectCwd: "/workspace/project-a" };
  const resolvedNames = (legacyContext?: typeof context) =>
    resolveAgentTools(configured, projectId, undefined, legacyContext).servers.map(
      ({ name }) => name,
    );
  expect(resolvedNames(context)).toEqual(["docs", "legacy", "tracker"]);
  const compatible = resolveAgentTools(configured, projectId, undefined, context);
  expect(compatible.legacyServers).toMatchObject([
    { id: "context7", name: "Context7", transport: "stdio" },
    { name: "legacy-cwd", transport: "stdio", cwd: "/fixtures/mcp" },
    { name: "legacy-sse", transport: "sse" },
  ]);
  expect(
    resolveAgentTools(configured, projectId, undefined, {
      ...context,
      providerInstanceId: claude,
    }).legacyServers,
  ).toBeUndefined();
  expect(compatible.fingerprint).toMatch(/^[a-f0-9]{64}$/);
  expect(compatible.fingerprint).not.toContain("fixture-token");
  expect(resolvedNames({ ...context, providerInstanceId: claude })).toEqual(["docs", "tracker"]);
  expect(resolvedNames({ ...context, projectCwd: "/workspace/project-b" })).toEqual([
    "docs",
    "tracker",
  ]);
  expect(resolvedNames()).toEqual(["docs", "tracker"]);
});
