import { expect, it } from "@effect/vitest";
import {
  EnvironmentId,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
  type ProjectKnowledgeFindResult,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as McpInvocationContext from "../../McpInvocationContext.ts";
import { OrchestratorV2 } from "../../../orchestration-v2/Orchestrator.ts";
import { ProjectStoreV2 } from "../../../orchestration-v2/ProjectStore.ts";
import {
  ProjectKnowledge,
  type ProjectKnowledgeWorkspace,
} from "../../../projectKnowledge/ProjectKnowledge.ts";
import * as ProjectMemoryPolicy from "../../../projectMemory/ProjectMemoryPolicy.ts";
import { invokeProjectKnowledge } from "./handlers.ts";

const threadId = ThreadId.make("thread-project-knowledge");
const projectId = ProjectId.make("project-knowledge");
const canonicalRoot = "/workspace/canonical-project";
const worktree = "/workspace/canonical-project/.t3/worktrees/feature";

const invocation = (projectKnowledgeEnabled?: boolean) =>
  McpInvocationContext.McpInvocationContext.of({
    environmentId: EnvironmentId.make("environment-project-knowledge"),
    thread: {
      threadId,
      providerSessionId: "provider-session-project-knowledge",
      providerInstanceId: ProviderInstanceId.make("codex"),
    },
    client: undefined,
    requestNamespace: "provider-session-project-knowledge",
    capabilities: new Set(["workspace"]),
    issuedAt: 1,
    ...(projectKnowledgeEnabled === undefined ? {} : { projectKnowledgeEnabled }),
  });

const projection = Layer.mock(OrchestratorV2)({
  getThreadShell: () =>
    Effect.succeed({ id: threadId, projectId, deletedAt: null, worktreePath: worktree } as never),
}).pipe(
  Layer.provideMerge(
    Layer.mock(ProjectStoreV2)({
      get: () => Effect.succeedSome({ projectId, workspaceRoot: canonicalRoot } as never),
    }),
  ),
);

const findResult: ProjectKnowledgeFindResult = {
  files: [{ path: "apps/server/src/auth/Session.ts", reasons: ["path: auth"], lines: [] }],
  areas: [{ path: "apps/server/src/auth", files: 1 }],
  notes: [],
  truncated: false,
};

const run = (options: {
  readonly enabled?: boolean;
  readonly actor: "root" | "child";
  readonly graph?: boolean;
}) => {
  const calls: Array<ProjectKnowledgeWorkspace> = [];
  const knowledge = ProjectKnowledge.of({
    find: (workspace) => {
      calls.push(workspace);
      return Effect.succeed(findResult);
    },
    place: () => Effect.die("unused"),
    map: () => Effect.die("unused"),
    graph: (workspace) => {
      calls.push(workspace);
      return Effect.succeed({ nodes: [], edges: [], truncated: false });
    },
    notes: () => Effect.die("unused"),
    saveNote: () => Effect.die("unused"),
    deleteNote: () => Effect.die("unused"),
  });
  const effect = invokeProjectKnowledge(
    options.graph
      ? { action: "graph", query: "sessions" }
      : { action: "find", query: "authentication" },
  ).pipe(
    Effect.provideService(McpInvocationContext.McpInvocationContext, invocation(options.enabled)),
    Effect.provideService(ProjectKnowledge, knowledge),
    Effect.provideService(
      ProjectMemoryPolicy.ProjectMemoryPolicy,
      ProjectMemoryPolicy.ProjectMemoryPolicy.of({
        resolve: () => Effect.succeed({ actor: options.actor }),
      }),
    ),
    Effect.provide(projection),
  );
  return { calls, effect };
};

it.effect("searches the thread's worktree and keeps notes with the canonical project", () =>
  Effect.gen(function* () {
    const { calls, effect } = run({ enabled: true, actor: "root" });
    expect(yield* effect).toEqual({ action: "find", result: findResult });
    expect(calls).toEqual([
      {
        workspaceRoot: worktree,
        memory: { projectId, workspaceRoot: canonicalRoot, threadId, actor: "root" },
      },
    ]);
  }),
);

it.effect("lets child agents read with their own memory actor", () =>
  Effect.gen(function* () {
    const { calls, effect } = run({ actor: "child" });
    expect((yield* effect).action).toBe("find");
    expect(calls[0]?.memory.actor).toBe("child");
  }),
);

it.effect("refuses while the feature is switched off", () =>
  Effect.gen(function* () {
    const { calls, effect } = run({ enabled: false, actor: "root" });
    const error = yield* Effect.flip(effect);
    expect(error._tag).toBe("ProjectKnowledgeError");
    expect("reason" in error && error.reason).toBe("disabled");
    expect(calls).toEqual([]);
  }),
);

it.effect("scopes graph queries to the active worktree and honours the feature switch", () =>
  Effect.gen(function* () {
    const allowed = run({ actor: "child", graph: true });
    expect((yield* allowed.effect).action).toBe("graph");
    expect(allowed.calls[0]?.workspaceRoot).toBe(worktree);
    const denied = run({ actor: "root", graph: true, enabled: false });
    expect(yield* Effect.flip(denied.effect)).toMatchObject({ reason: "disabled" });
    expect(denied.calls).toHaveLength(0);
  }),
);
