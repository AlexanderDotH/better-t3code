import { EnvironmentId, ProjectId, SourceControlProviderKind, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  buildHomeProjectScopes,
  resolveHomeProjectFilterScope,
} from "../state/homeProjectScopes.ts";
import type { EnvironmentProject } from "../state/models.ts";
import {
  HIDDEN_THREAD_KEY_LIMIT,
  areProjectsHidden,
  areThreadsHidden,
  deriveProjectGroupingOverrideKey,
  partitionHiddenProjects,
  partitionHiddenThreads,
  withProjectsHidden,
  withThreadsHidden,
} from "../state/projectGrouping.ts";

const environmentId = EnvironmentId.make("environment");
const repositoryIdentity = {
  canonicalKey: "github.com/t3tools/t3code",
  locator: {
    source: "git-remote" as const,
    remoteName: "upstream",
    remoteUrl: "https://github.com/t3tools/t3code.git",
  },
  provider: SourceControlProviderKind.make("github"),
  owner: "t3tools",
  name: "t3code",
  displayName: "T3 Code",
};

function makeProject(
  id: string,
  workspaceRoot: string,
  overrides: Partial<EnvironmentProject> = {},
): EnvironmentProject {
  return {
    environmentId,
    id: ProjectId.make(id),
    title: id,
    workspaceRoot,
    repositoryIdentity,
    defaultModelSelection: null,
    scripts: [],
    createdAt: "2026-07-01T00:00:00.000Z",
    updatedAt: "2026-07-01T00:00:00.000Z",
    ...overrides,
  };
}

describe("hidden projects", () => {
  const remote = EnvironmentId.make("remote");
  const local = makeProject("shared", "/work/t3code");
  const other = makeProject("shared", "/work/t3code", { environmentId: remote });
  const ref = (project: EnvironmentProject) => ({
    environmentId: project.environmentId,
    projectId: project.id,
  });

  it("hides one machine's checkout and keeps the rest of its group listed", () => {
    const hiddenKeys = withProjectsHidden([], [ref(local)], true);
    const { listed, hidden } = partitionHiddenProjects([local, other], hiddenKeys);
    expect({ listed, hidden }).toEqual({ listed: [other], hidden: [local] });
    expect(areProjectsHidden(hiddenKeys, [ref(local)])).toBe(true);
    expect(areProjectsHidden(hiddenKeys, [ref(local), ref(other)])).toBe(false);
  });

  it("shows a hidden group again without touching other hidden projects", () => {
    const unrelated = makeProject("unrelated", "/work/unrelated");
    const onlyUnrelated = withProjectsHidden([], [ref(unrelated)], true);
    const all = withProjectsHidden(onlyUnrelated, [ref(local), ref(other)], true);
    expect(partitionHiddenProjects([local, other, unrelated], all).listed).toEqual([]);
    expect(withProjectsHidden(all, [ref(local)], true)).toHaveLength(all.length);
    expect(withProjectsHidden(all, [ref(local), ref(other)], false)).toEqual(onlyUnrelated);
  });
});

describe("hidden threads", () => {
  const thread = (id: string, waits: Partial<{ hasPendingApprovals: boolean }> = {}) => ({
    environmentId,
    id: ThreadId.make(id),
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    pendingSubagentRequest: null,
    ...waits,
  });
  const ref = (entry: ReturnType<typeof thread>) => ({
    environmentId: entry.environmentId,
    threadId: entry.id,
  });

  it("hides a chat until it waits for the user, and shows it again on restore", () => {
    const quiet = thread("quiet");
    const asking = thread("asking", { hasPendingApprovals: true });
    const hiddenKeys = withThreadsHidden([], [ref(quiet), ref(asking)], true);
    expect(partitionHiddenThreads([quiet, asking], hiddenKeys)).toEqual({
      listed: [asking],
      hidden: [quiet],
    });
    expect(areThreadsHidden(hiddenKeys, [ref(quiet)])).toBe(true);
    const restored = withThreadsHidden(hiddenKeys, [ref(quiet)], false);
    expect(partitionHiddenThreads([quiet], restored).listed).toEqual([quiet]);
  });

  it("keeps only the most recently hidden chats", () => {
    const many = Array.from({ length: HIDDEN_THREAD_KEY_LIMIT + 1 }, (_, index) =>
      ref(thread(`thread-${index}`)),
    );
    const hiddenKeys = withThreadsHidden([], many, true);
    expect(hiddenKeys).toHaveLength(HIDDEN_THREAD_KEY_LIMIT);
    expect(areThreadsHidden(hiddenKeys, [many[0]!])).toBe(false);
    expect(areThreadsHidden(hiddenKeys, [many.at(-1)!])).toBe(true);
  });
});

describe("home project scopes", () => {
  it("keeps a saved checkout override when building and resolving the filter", () => {
    const local = makeProject("local", "/work/one");
    const other = makeProject("other", "/work/two");
    const input = {
      projects: [local, other],
      environmentId: null,
      projectGroupingMode: "repository" as const,
    };
    expect(buildHomeProjectScopes(input)).toHaveLength(1);
    const projectGroupingOverrides = {
      [deriveProjectGroupingOverrideKey(local)]: "separate" as const,
    };
    const scopes = buildHomeProjectScopes({ ...input, projectGroupingOverrides });
    expect(scopes).toHaveLength(2);
    const localScope = scopes.find((scope) => scope.representative.id === local.id);
    expect(localScope?.projectRefs).toEqual([{ environmentId, projectId: local.id }]);
    expect(
      resolveHomeProjectFilterScope(scopes, input.projects, {
        selectedProjectKey: localScope?.key ?? null,
        projectGroupingMode: input.projectGroupingMode,
        projectGroupingOverrides,
      }),
    ).toBe(localScope);
  });
});
