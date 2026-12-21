import {
  type AgentMcpServer,
  McpServerId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
  type SkillDescriptor,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  buildToolsBoard,
  toolsBoardDrop,
  toolsBoardDuplicate,
  toolsBoardRemoveServer,
  toolsBoardSaveServer,
  toolsBoardSetTarget,
} from "./toolsBoard.ts";

function provider(id: string, driver: string): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(id),
    driver: ProviderDriverKind.make(driver),
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: "2026-10-16T08:00:00.000Z",
    models: [],
    slashCommands: [],
    skills: [],
  };
}

const codex = provider("work", "codex");
const claude = provider("personal", "claudeAgent");
const other = provider("other", "custom");
const providers = [codex, claude, other, { ...provider("off", "codex"), enabled: false }];
const config = {
  enabled: true,
  transport: { type: "stdio" as const, command: "rider", args: [], env: [] },
};
const settings = { mcpServers: {}, mcpServerProviders: {}, mcp: { servers: [] } };

describe("tools board", () => {
  it("moves only the selected instance and never rewrites credentials when routing changes", () => {
    const target = [codex.instanceId, claude.instanceId];
    const lanes = buildToolsBoard({
      tab: "mcp",
      providers,
      settings: {
        ...settings,
        mcpServers: { rider: config, shared: config },
        mcpServerProviders: { rider: target },
      },
    });
    expect(lanes.map((lane) => lane.cards.map((card) => card.name))).toEqual([
      [],
      ["shared"],
      ["rider"],
      ["rider"],
      [],
    ]);
    const [disabled, all, work, personal, another] = lanes;
    const card = work!.cards[0]!;
    expect(toolsBoardDrop(card, work!, another!)).toEqual({
      kind: "settings",
      patch: { mcpServerProviders: { rider: ["personal", "other"] } },
    });
    expect(toolsBoardDrop(card, work!, personal!)).toEqual({
      kind: "settings",
      patch: { mcpServerProviders: { rider: ["personal"] } },
    });
    expect(toolsBoardDrop(card, work!, all!)).toEqual({
      kind: "settings",
      patch: { mcpServerProviders: { rider: null } },
    });
    expect(toolsBoardDrop(all!.cards[0]!, all!, personal!)).toEqual({
      kind: "adopt",
      input: {
        name: "shared-2",
        source: { kind: "saved", name: "shared", override: true },
        providers: ["personal"],
      },
    });
    expect(toolsBoardDuplicate(card)).toEqual({
      kind: "adopt",
      input: {
        name: "rider-2",
        source: { kind: "saved", name: "rider", override: false },
        providers: target,
      },
    });
    expect(toolsBoardDrop(card, work!, disabled!)).toEqual({
      kind: "settings",
      patch: { mcpServers: { rider: { ...config, enabled: false } } },
    });
    const [off] = buildToolsBoard({
      tab: "mcp",
      providers,
      settings: { ...settings, mcpServers: { rider: { ...config, enabled: false } } },
    });
    expect(toolsBoardDrop(off!.cards[0]!, off!, work!)).toEqual({
      kind: "settings",
      patch: { mcpServers: { rider: config }, mcpServerProviders: { rider: ["work"] } },
    });
    expect(toolsBoardSetTarget(card, [])).toEqual({ kind: "blocked", reason: "empty-target" });
    expect(toolsBoardRemoveServer("rider")).toEqual({
      mcpServers: { rider: null },
      mcpServerProviders: { rider: null },
    });
    expect(toolsBoardSaveServer("new", config, target, "rider")).toEqual({
      mcpServers: { new: config, rider: null },
      mcpServerProviders: { new: target, rider: null },
    });
  });

  it("keeps the original source for adoption and marks the matching copy after a name conflict", () => {
    const source = { agent: "Codex", driver: codex.driver, file: "~/.codex/config.toml" };
    const server: AgentMcpServer = {
      name: "Rider",
      transport: config.transport,
      sources: [source, { agent: "Claude", driver: claude.driver, file: "~/.claude.json" }],
      valuesToEnter: [],
      dropped: [],
    };
    const taken = { rider: { ...config, transport: { ...config.transport, args: ["--other"] } } };
    const board = (adopted: boolean) =>
      buildToolsBoard({
        tab: "mcp",
        providers,
        settings: { ...settings, mcpServers: adopted ? { ...taken, "rider-2": config } : taken },
        agentServers: [server],
      });
    const [, all, work, personal] = board(false);
    const card = work!.cards[0]!;
    const expected = {
      name: "rider-2",
      source: {
        kind: "file",
        name: "Rider",
        file: source.file,
        driver: source.driver,
      },
    };
    expect(toolsBoardDrop(card, work!, all!)).toEqual({ kind: "adopt", input: expected });
    expect(toolsBoardDrop(card, work!, personal!)).toEqual({
      kind: "adopt",
      input: { ...expected, providers: [claude.instanceId] },
    });
    const saved = board(true);
    expect(saved[2]!.cards[0]).toMatchObject({ covered: true, blocked: "covered" });
    expect(saved[3]!.cards[0]).toMatchObject({ covered: true, blocked: "covered" });
  });

  it("refuses lossy legacy imports and keeps project settings outside the board", () => {
    const legacy = {
      id: McpServerId.make("old-rider"),
      name: "rider",
      enabled: true,
      scope: "global" as const,
      providerRouting: { mode: "all" as const },
      transport: "stdio" as const,
      command: "rider",
      args: [],
      env: {},
    };
    const [, all, work] = buildToolsBoard({
      tab: "mcp",
      providers,
      settings: {
        ...settings,
        mcp: {
          servers: [
            legacy,
            { ...legacy, id: McpServerId.make("cwd"), cwd: "/local" },
            {
              ...legacy,
              id: McpServerId.make("sse"),
              transport: "sse",
              url: "https://example.org",
              headers: {},
            },
            { ...legacy, scope: "project" },
          ],
        },
      },
    });
    expect(all!.cards).toHaveLength(3);
    expect(toolsBoardDrop(all!.cards[0]!, all!, work!)).toEqual({
      kind: "adopt",
      input: {
        source: { kind: "legacy", id: legacy.id, copy: "override" },
        name: "rider-2",
        providers: ["work"],
      },
    });
    expect(toolsBoardDrop(all!.cards[1]!, all!, work!)).toEqual({ kind: "blocked", reason: "cwd" });
    expect(toolsBoardDrop(all!.cards[2]!, all!, work!)).toEqual({ kind: "blocked", reason: "sse" });
  });

  it("shares T3 skills and blocks exclusions that the provider filesystem cannot enforce", () => {
    const skill: SkillDescriptor = {
      id: "local",
      name: "review",
      path: "/t3/skills/review/SKILL.md",
      readOnly: false,
      enabled: true,
      scope: "global",
      providerSupport: [],
      sharing: { target: [], requiredProviders: [codex.instanceId] },
    };
    const [, all, work, , another, local] = buildToolsBoard({
      tab: "skills",
      providers,
      settings,
      skills: [
        skill,
        {
          ...skill,
          id: "shared",
          path: "/skills/review/SKILL.md",
          readOnly: true,
          sharing: { target: "all", requiredProviders: [codex.instanceId] },
        },
      ],
    });
    expect(toolsBoardDrop(local!.cards[0]!, local!, all!)).toEqual({
      kind: "share",
      input: { path: skill.path, name: skill.name, target: "all" },
    });
    const shared = all!.cards[0]!;
    expect(toolsBoardSetTarget(shared, [claude.instanceId])).toEqual({
      kind: "blocked",
      reason: "required-provider",
    });
    expect(toolsBoardDrop(shared, all!, another!)).toEqual({
      kind: "blocked",
      reason: "unsupported-provider",
    });
    expect(toolsBoardDrop(shared, all!, work!)).toEqual({
      kind: "share",
      input: {
        name: "review",
        path: "/skills/review/SKILL.md",
        target: ["work"],
        copyAs: "review-2",
        override: true,
      },
    });
  });
});
