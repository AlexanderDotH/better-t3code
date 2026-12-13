import { describe, expect, it } from "vite-plus/test";

import {
  resolveGitDeckCardIds,
  resolveGitDeckIsRepository,
  resolveScopedWorkspaceDeckActiveCard,
  shouldLoadGitRepositoryInsights,
  shouldLoadGitWorkbenchData,
} from "./GitWorkspaceDeckController.model";

describe("workspace deck controller policy", () => {
  it("does not render the previous chat's workspace card while the next chat loads", () => {
    expect(
      resolveScopedWorkspaceDeckActiveCard({
        availableCardIds: ["chat", "git", "mcp"],
        currentSelection: { card: "mcp", scopeKey: "environment:/repo:thread-a" },
        rememberedCard: null,
        scopeKey: "environment:/repo:thread-b",
      }),
    ).toBe("chat");
  });

  it("registers Git between Chat and MCP only after repository capability is confirmed", () => {
    expect(
      resolveGitDeckCardIds({
        cwd: "/repo",
        isRepository: true,
        workbenchSupported: true,
      }),
    ).toEqual(["chat", "git", "mcp"]);

    expect(
      resolveGitDeckCardIds({
        cwd: "/repo",
        isRepository: null,
        workbenchSupported: true,
      }),
    ).toEqual(["chat", "mcp"]);
    expect(
      resolveGitDeckCardIds({
        cwd: "/repo",
        isRepository: false,
        workbenchSupported: true,
      }),
    ).toEqual(["chat", "mcp"]);
    expect(
      resolveGitDeckCardIds({
        cwd: "/repo",
        isRepository: true,
        workbenchSupported: false,
      }),
    ).toEqual(["chat", "mcp"]);
    expect(
      resolveGitDeckCardIds({
        cwd: null,
        isRepository: true,
        workbenchSupported: true,
      }),
    ).toEqual(["chat", "mcp"]);
  });

  it("takes a checkout for a repository while its first status read is pending", () => {
    const pending = { status: null, statusPending: true } as const;
    expect(resolveGitDeckIsRepository({ ...pending, remembered: undefined })).toBe(true);
    expect(resolveGitDeckIsRepository({ ...pending, remembered: false })).toBe(false);
    expect(
      resolveGitDeckIsRepository({ status: null, statusPending: false, remembered: true }),
    ).toBeNull();
    expect(
      resolveGitDeckIsRepository({
        status: { isRepo: false },
        statusPending: true,
        remembered: true,
      }),
    ).toBe(false);
  });

  it("loads detailed Git data only while the available Git card is active or expanded", () => {
    expect(
      shouldLoadGitWorkbenchData({
        activeCard: "git",
        expandedCard: null,
        gitAvailable: true,
      }),
    ).toBe(true);
    expect(
      shouldLoadGitWorkbenchData({
        activeCard: "chat",
        expandedCard: "git",
        gitAvailable: true,
      }),
    ).toBe(true);
    expect(
      shouldLoadGitWorkbenchData({
        activeCard: "mcp",
        expandedCard: "mcp",
        gitAvailable: true,
      }),
    ).toBe(false);
    expect(
      shouldLoadGitWorkbenchData({
        activeCard: "git",
        expandedCard: "git",
        gitAvailable: false,
      }),
    ).toBe(false);
  });

  it("loads repository insights only for the expanded Overview tab", () => {
    expect(
      shouldLoadGitRepositoryInsights({
        activeTab: "overview",
        expandedCard: null,
        gitAvailable: true,
      }),
    ).toBe(false);
    expect(
      shouldLoadGitRepositoryInsights({
        activeTab: "overview",
        expandedCard: "git",
        gitAvailable: true,
      }),
    ).toBe(true);
    expect(
      shouldLoadGitRepositoryInsights({
        activeTab: "changes",
        expandedCard: "git",
        gitAvailable: true,
      }),
    ).toBe(false);
    expect(
      shouldLoadGitRepositoryInsights({
        activeTab: "overview",
        expandedCard: "mcp",
        gitAvailable: true,
      }),
    ).toBe(false);
    expect(
      shouldLoadGitRepositoryInsights({
        activeTab: "overview",
        expandedCard: "git",
        gitAvailable: false,
      }),
    ).toBe(false);
  });
});
