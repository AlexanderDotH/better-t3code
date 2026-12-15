import { EnvironmentId, ProviderInstanceId, RunId, type VcsRef } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";
import { dedupeRemoteBranchesWithLocalMatches } from "@t3tools/shared/git";
import {
  isWorktreeChangeBlocked,
  resolveBranchSelectionTarget,
  resolveDraftEnvModeAfterBranchChange,
  resolveBranchToolbarValue,
  resolveConfirmedSelectedRef,
  resolveLocalCheckoutBranchMismatch,
  sanitizeNewRefName,
  shouldIncludeBranchPickerItem,
  isBranchHoldCurrent,
  shouldShowComposerContextStrip,
} from "./BranchToolbar.logic";

it("keeps collapsed Classic controls reachable without a persistent workspace strip", () => {
  const expanded = {
    isDraftHeroState: false,
    persistInActiveThreads: false,
    hasActiveProject: true,
    isGitRepo: false,
    showEnvironmentIndicator: false,
    showRestingControls: false,
  };
  expect(shouldShowComposerContextStrip(expanded)).toBe(false);
  expect(shouldShowComposerContextStrip({ ...expanded, showRestingControls: true })).toBe(true);
  expect(
    shouldShowComposerContextStrip({
      ...expanded,
      showRestingControls: true,
      hasActiveProject: false,
    }),
  ).toBe(false);
  expect(shouldShowComposerContextStrip(expanded)).toBe(false);
});

describe("resolveDraftEnvModeAfterBranchChange", () => {
  it("switches to local mode when returning from an existing worktree to the main worktree", () => {
    expect(
      resolveDraftEnvModeAfterBranchChange({
        nextWorktreePath: null,
        currentWorktreePath: "/repo/.t3/worktrees/feature-a",
        effectiveEnvMode: "worktree",
      }),
    ).toBe("local");
  });

  it("uses worktree mode when selecting a ref already attached to a worktree", () => {
    expect(
      resolveDraftEnvModeAfterBranchChange({
        nextWorktreePath: "/repo/.t3/worktrees/feature-a",
        currentWorktreePath: null,
        effectiveEnvMode: "local",
      }),
    ).toBe("worktree");
  });
});

describe("resolveBranchToolbarValue", () => {
  it.each([
    ["the checkout's branch", "local", null, "feature", "feature"],
    ["the thread's branch until status loads", "local", null, undefined, "main"],
    ["the new worktree's base, not the checkout's", "worktree", null, null, "main"],
  ] as const)("shows %s", (_label, envMode, activeWorktreePath, currentGitBranch, expected) => {
    expect(
      resolveBranchToolbarValue({
        envMode,
        activeWorktreePath,
        activeThreadBranch: "main",
        currentGitBranch,
      }),
    ).toBe(expected);
  });
});

describe("resolveLocalCheckoutBranchMismatch", () => {
  it("detects when a local thread is associated with a different branch than the checkout", () => {
    expect(
      resolveLocalCheckoutBranchMismatch({
        effectiveEnvMode: "local",
        activeWorktreePath: null,
        activeThreadBranch: "feature/thread",
        currentGitBranch: "feature/current",
      }),
    ).toEqual({
      threadBranch: "feature/thread",
      currentBranch: "feature/current",
    });
  });
});

describe("dedupeRemoteBranchesWithLocalMatches", () => {
  it.each([
    ["feature/demo", "origin/feature/demo", true],
    ["feature/demo", "feature/demo", false],
  ])("filters origin ref %s / %s (hidden: %s)", (localName, remoteName, hidden) => {
    const input: VcsRef[] = [
      {
        name: localName,
        current: false,
        isDefault: false,
        worktreePath: null,
      },
      {
        name: remoteName,
        isRemote: true,
        remoteName: "origin",
        current: false,
        isDefault: false,
        worktreePath: null,
      },
      {
        name: "origin/feature/remote-only",
        isRemote: true,
        remoteName: "origin",
        current: false,
        isDefault: false,
        worktreePath: null,
      },
    ];

    const result = dedupeRemoteBranchesWithLocalMatches(input);
    const expected = hidden ? [input[0], input[2]] : input;
    expect(result).toEqual(expected);
    for (const [index, ref] of result.entries()) {
      expect(ref).toBe(expected[index]);
    }
  });
});

describe("resolveBranchSelectionTarget", () => {
  it("reuses an existing secondary worktree for the selected ref", () => {
    expect(
      resolveBranchSelectionTarget({
        activeProjectCwd: "/repo/nested-checkout/packages/app",
        activeProjectCheckoutRoot: "/repo/nested-checkout",
        activeWorktreePath: null,
        refName: { isDefault: true, worktreePath: "/repo" },
      }),
    ).toEqual({
      checkoutCwd: "/repo",
      nextWorktreePath: "/repo",
      reuseExistingWorktree: true,
      staysInActiveCheckout: false,
      createsWorktree: false,
    });
    expect(
      resolveBranchSelectionTarget({
        activeProjectCwd: "/repo",
        activeWorktreePath: "/repo/.t3/worktrees/feature-a",
        refName: {
          isDefault: false,
          worktreePath: "/repo/.t3/worktrees/feature-b",
        },
      }),
    ).toEqual({
      checkoutCwd: "/repo/.t3/worktrees/feature-b",
      nextWorktreePath: "/repo/.t3/worktrees/feature-b",
      reuseExistingWorktree: true,
      staysInActiveCheckout: false,
      createsWorktree: false,
    });
  });

  it("switches back to the main repo when the ref already lives there", () => {
    // A subdirectory project's own checkout is reported at the repository root.
    // The checkout root is undefined until the project's status loads.
    for (const [activeProjectCwd, activeWorktreePath, activeProjectCheckoutRoot] of [
      ["/repo", "/repo/.t3/worktrees/feature-a", "/repo"],
      ["/repo/packages/app", "/repo/.t3/worktrees/feature-a", "/repo"],
      ["/repo/packages/app", null, "/repo"],
      ["/repo/packages/app", "/repo/.t3/worktrees/feature-a", undefined],
      ["/repo/packages/app", null, undefined],
    ] as const) {
      expect(
        resolveBranchSelectionTarget({
          activeProjectCwd,
          activeProjectCheckoutRoot,
          activeWorktreePath,
          refName: {
            isDefault: true,
            worktreePath: "/repo",
          },
        }),
      ).toEqual({
        checkoutCwd: "/repo",
        nextWorktreePath: null,
        reuseExistingWorktree: true,
        // A ref listed in the thread's own checkout may be stale, so it is checked out, not assumed.
        staysInActiveCheckout: activeWorktreePath === null,
        createsWorktree: false,
      });
    }
  });

  it("keeps checkout in the current worktree for non-default refs", () => {
    expect(
      resolveBranchSelectionTarget({
        activeProjectCwd: "/repo",
        activeWorktreePath: "/repo/.t3/worktrees/feature-a",
        refName: {
          isDefault: false,
          worktreePath: null,
        },
      }),
    ).toEqual({
      checkoutCwd: "/repo/.t3/worktrees/feature-a",
      nextWorktreePath: "/repo/.t3/worktrees/feature-a",
      reuseExistingWorktree: false,
      staysInActiveCheckout: true,
      createsWorktree: false,
    });
  });

  describe("only for this chat", () => {
    const own = "/repo/.t3/worktrees/feature-a";
    const pick = (
      input: Pick<
        Parameters<typeof resolveBranchSelectionTarget>[0],
        "activeWorktreePath" | "activeWorktreeShared" | "refName"
      >,
    ) =>
      resolveBranchSelectionTarget({
        activeProjectCwd: "/repo",
        activeProjectCheckoutRoot: "/repo",
        onlyThisChat: true,
        ...input,
      });

    it.each([
      ["the project folder", { activeWorktreePath: null }],
      ["a worktree other chats use", { activeWorktreePath: own, activeWorktreeShared: true }],
    ])("gives a free branch its own worktree instead of switching %s", (_checkout, active) => {
      for (const isDefault of [false, true]) {
        expect(pick({ ...active, refName: { isDefault, worktreePath: null } })).toMatchObject({
          createsWorktree: true,
          reuseExistingWorktree: false,
          staysInActiveCheckout: false,
        });
      }
    });

    it("switches a worktree the chat has to itself, also to the default branch", () => {
      for (const isDefault of [false, true]) {
        expect(
          pick({ activeWorktreePath: own, refName: { isDefault, worktreePath: null } }),
        ).toEqual({
          checkoutCwd: own,
          nextWorktreePath: own,
          reuseExistingWorktree: false,
          staysInActiveCheckout: true,
          createsWorktree: false,
        });
      }
    });

    it("joins the checkout a branch already has", () => {
      for (const [worktreePath, nextWorktreePath] of [
        ["/repo", null],
        ["/repo/.t3/worktrees/feature-b", "/repo/.t3/worktrees/feature-b"],
      ] as const) {
        expect(
          pick({ activeWorktreePath: own, refName: { isDefault: false, worktreePath } }),
        ).toMatchObject({ nextWorktreePath, reuseExistingWorktree: true, createsWorktree: false });
      }
    });
  });
});

describe("isWorktreeChangeBlocked", () => {
  const runtime = (status: "preparing" | "running" | "completed") => ({
    status,
    activeRunId: status === "completed" ? null : RunId.make("run"),
    providerInstanceId: ProviderInstanceId.make("codex"),
    providerName: null,
    lastError: null,
  });

  it.each([
    ["preparing", "/repo/wt-a", null, true],
    ["running", "/repo/wt-a", "/repo/wt-b", true],
    ["running", "/repo/wt-a", "/repo/wt-a", false],
    ["completed", "/repo/wt-a", null, false],
  ] as const)(
    "a %s turn moving %s -> %s is blocked: %s",
    (status, currentWorktreePath, nextWorktreePath, blocked) => {
      expect(
        isWorktreeChangeBlocked({
          runtime: runtime(status),
          currentWorktreePath,
          nextWorktreePath,
        }),
      ).toBe(blocked);
    },
  );
});

describe("shouldIncludeBranchPickerItem", () => {
  it("matches a Greek branch when the lowercased query ends in final sigma", () => {
    for (const normalizedQuery of ["feature/ΟΣ".toLowerCase(), "feature/οσ"]) {
      expect(
        shouldIncludeBranchPickerItem({
          itemValue: "feature/ΟΣΑ",
          normalizedQuery,
          createBranchItemValue: null,
          checkoutPullRequestItemValue: null,
        }),
      ).toBe(true);
    }
  });
});

describe("isBranchHoldCurrent", () => {
  const environmentId = EnvironmentId.make("env-a");
  const hold = {
    branch: "feature",
    environmentId,
    checkouts: [{ cwd: "/repo", replaces: "main" }],
  };
  const current = { canonicalBranch: "main", environmentId, cwd: "/repo" };

  it("keeps showing the checked-out branch while status still reports the old one", () => {
    expect(isBranchHoldCurrent(hold, current)).toBe(true);
  });

  it("lets go once status moves, even to a different branch than the checkout", () => {
    for (const canonicalBranch of ["feature", "other", null]) {
      expect(isBranchHoldCurrent(hold, { ...current, canonicalBranch })).toBe(false);
    }
  });
});

describe("sanitizeNewRefName", () => {
  it("collapses a run of whitespace into a single dash", () => {
    expect(sanitizeNewRefName("new   branch")).toBe("new-branch");
  });
});

describe("resolveConfirmedSelectedRef", () => {
  const listed: VcsRef = {
    name: "previous",
    isRemote: false,
    current: false,
    isDefault: false,
    worktreePath: "/worktree-b",
  };

  it.each([
    [
      "the claimed worktree still has it checked out",
      [{ ...listed, current: true }],
      "/worktree-b",
    ],
    ["the claimed worktree lists it but not as current", [listed], null],
  ] as const)("%s", (_label, refs, expected) => {
    expect(resolveConfirmedSelectedRef(listed, refs === null ? null : { refs }).worktreePath).toBe(
      expected,
    );
  });
});
