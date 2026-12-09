import { describe, expect, it } from "vite-plus/test";

import { resolveThreadGitCheckout } from "./DiffPanel.repository";

const repositories = [
  { repositoryPath: "/project/app", name: "app", cwd: "/worktrees/run/app" },
  { repositoryPath: "/project/docs", name: "docs", cwd: "/worktrees/run/docs" },
];

describe("thread Git checkout", () => {
  it("uses the selected repository's worktree, not its project checkout", () => {
    const checkout = resolveThreadGitCheckout({
      repositories,
      repositoryPath: "/project/docs",
      listingPending: false,
      threadFolderIsRepo: true,
      threadCwd: "/worktrees/run/app",
    });
    expect(checkout.cwd).toBe("/worktrees/run/docs");
  });

  it("does not route actions to the thread checkout while the saved repository loads", () => {
    const checkout = resolveThreadGitCheckout({
      repositories,
      repositoryPath: "/project/another",
      listingPending: true,
      threadFolderIsRepo: true,
      threadCwd: "/worktrees/run/app",
    });
    expect(checkout.cwd).toBeNull();
  });

  it("uses the latest changed repository when the thread runs outside one", () => {
    const checkout = resolveThreadGitCheckout({
      repositories,
      repositoryPath: null,
      listingPending: false,
      threadFolderIsRepo: false,
      threadCwd: "/worktrees/run",
    });
    expect(checkout.cwd).toBe("/worktrees/run/app");
  });
});
