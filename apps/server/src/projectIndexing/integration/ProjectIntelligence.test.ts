// @effect-diagnostics nodeBuiltinImport:off -- The live stores require an isolated filesystem and real source files.
import * as NodePath from "node:path";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import { expect, it } from "@effect/vitest";
import {
  DEFAULT_PROJECT_INDEX_SETTINGS,
  EnvironmentId,
  KnowledgeGraphScopeId,
  KnowledgeGraphQueryResultV1,
  ProjectIndexQueryResultV1,
  ProjectId,
  type KnowledgeGraphScopeV1,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Layer from "effect/Layer";
import { ProjectGraphProjection } from "../../knowledge-graph/runtime/KnowledgeGraphRuntimeService.ts";
import { layerTest } from "../../serverSettings.ts";
import { ProjectIndexingBridge } from "../runtime/ProjectIndexingBridge.ts";
import { ProjectIntelligenceSemantic } from "../semantic/ProjectIntelligenceSemantic.ts";
import { openKnowledgeKvStore } from "../persistence/KnowledgeStoreKv.ts";
import {
  extractSyntheticIndexFixture,
  publishSyntheticIndexFixture,
} from "../acceptance/SyntheticIndexFixture.ts";
import * as Raw from "../query/ProjectContextQuery.ts";
import * as Intelligence from "./ProjectIntelligence.ts";
import * as Projection from "./ProjectGraphProjection.ts";
import { resolvedScope } from "./ProjectIndexingBridgeLive.ts";

const validIndexResult = Schema.is(ProjectIndexQueryResultV1);
const validGraphResult = Schema.is(KnowledgeGraphQueryResultV1);
it.live(
  "serves one published worktree revision through both graph contracts and drops changed evidence",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const root = yield* Effect.acquireRelease(
          Effect.promise(() => NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "t3-intelligence-"))),
          (path) => Effect.promise(() => NodeFSP.rm(path, { recursive: true, force: true })),
        );
        const workspaceRoot = yield* Effect.promise(() => NodeFSP.realpath(root));
        const projectId = ProjectId.make("fixture");
        const scope: KnowledgeGraphScopeV1 = {
          version: 1,
          scopeId: KnowledgeGraphScopeId.make("fixture-graph"),
          projectId,
          environmentId: EnvironmentId.make("fixture-server"),
          isWorktree: false,
          effectiveWorkspaceRoot: workspaceRoot,
        };
        const resolved = resolvedScope(scope);
        const batch = yield* Effect.promise(() =>
          extractSyntheticIndexFixture(workspaceRoot, [
            {
              path: "src/checkout.ts",
              content: "export function selectBranch() { return 'main'; }",
            },
            {
              path: "src/entry.ts",
              content:
                "import {selectBranch} from './checkout'; export const checkout = selectBranch();",
            },
            {
              path: "src/checkout.test.ts",
              content: "import {selectBranch} from './checkout'; selectBranch();",
            },
            { path: "AGENTS.md", content: "Preserve local checkout changes." },
          ]),
        );
        const store = yield* openKnowledgeKvStore({ workspaceRoot });
        yield* store.setSettings({ ...DEFAULT_PROJECT_INDEX_SETTINGS, enabled: true });
        const revision = yield* publishSyntheticIndexFixture(store, batch, "checkout");
        const bridge = Layer.succeed(
          ProjectIndexingBridge,
          ProjectIndexingBridge.of({
            resolveScope: () => Effect.succeed(resolved),
            listScopes: () => Effect.succeed([resolved]),
            capabilities: () => Effect.die("unexpected model lookup"),
            generate: () => Effect.die("unexpected model call"),
            admit: () => Effect.die("unexpected background call"),
            readDiff: () => Effect.die("unexpected diff"),
            reconcileWatchers: () => Effect.void,
          }),
        );
        const semantic = Layer.succeed(
          ProjectIntelligenceSemantic,
          ProjectIntelligenceSemantic.of({
            enrich: (graph) => Effect.succeed(graph),
            drain: () => Effect.void,
            invalidate: () => Effect.void,
          }),
        );
        const services = Projection.layer.pipe(
          Layer.provideMerge(Intelligence.layer),
          Layer.provide(Raw.layer),
          Layer.provide(bridge),
          Layer.provide(semantic),
          Layer.provide(layerTest({ projectIndexingEnabled: true })),
        );
        yield* Effect.gen(function* () {
          const service = yield* Intelligence.ProjectIntelligence;
          const project = yield* ProjectGraphProjection;
          const request = {
            operation: "task" as const,
            projectId,
            text: "selectBranch",
            includeGraph: true,
            maxTokens: 6000,
          };
          const answer = yield* service.query(request, "tool");
          expect(validIndexResult(answer)).toBe(true);
          expect(answer.revision).toEqual(revision);
          expect(answer.intelligence?.nodes.map((n) => n.path)).toContain("src/checkout.ts");
          expect(answer.intelligence?.diagnostics).toBeUndefined();
          const query = { queries: [{ id: "find", type: "task" as const, text: "selectBranch" }] };
          const result = yield* project.query(scope, query);
          expect(validGraphResult(result)).toBe(true);
          expect(result?.revision).toBe(revision);
          const node = result?.results[0]?.nodes.find((n) => n.source?.path === "src/checkout.ts");
          expect(node).toBeDefined();
          const details = yield* project.nodeContent(scope, node!.nodeId);
          expect(details?.excerpts[0]?.excerpt).toContain("selectBranch");
          yield* Effect.promise(() =>
            NodeFSP.writeFile(
              NodePath.join(workspaceRoot, "src/checkout.ts"),
              "export const changed = true;",
            ),
          );
          expect(
            (yield* service.query(request, "tool")).intelligence?.nodes.map((n) => n.path),
          ).not.toContain("src/checkout.ts");
          expect(yield* Effect.flip(project.nodeContent(scope, node!.nodeId))).toMatchObject({
            code: "revision-gap",
          });
          yield* store.setSettings({
            ...DEFAULT_PROJECT_INDEX_SETTINGS,
            enabled: false,
            lightweightEnabled: false,
          });
          expect(yield* project.query(scope, query)).toBeUndefined();
          expect((yield* Effect.flip(service.query(request, "client"))).code).toBe("disabled");
        }).pipe(Effect.provide(services));
      }),
    ),
);
