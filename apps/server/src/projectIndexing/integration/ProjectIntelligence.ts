import type { Snapshot } from "./ProjectIntelligenceIndex.ts";
import {
  KnowledgeGraphNodeId,
  PROJECT_INTELLIGENCE_OPERATIONS,
  ProjectIndexOperationError,
  type ProjectIndexQueryInput,
  type ProjectIndexQueryResultV1,
  type ProjectIntelligenceGraph,
  type ProjectIntelligenceEdge,
  type ProjectIntelligenceNode,
  type KnowledgeGraphQueryResultV1,
  type KnowledgeGraphQueryOperation,
  type ProjectIndexSettings,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Scope from "effect/Scope";
import * as Schema from "effect/Schema";
import * as Fiber from "effect/Fiber";
import { KnowledgeGraphRuntime } from "../../knowledge-graph/runtime/KnowledgeGraphRuntimeService.ts";
import { ServerSettingsService } from "../../serverSettings.ts";
import {
  ProjectIndexingBridge,
  type ResolvedProjectIndexScope,
} from "../runtime/ProjectIndexingBridge.ts";
import { isExcludedProjectPath } from "../runtime/ProjectIndexPathSettings.ts";
import { ProjectIndexLifecycle } from "../runtime/ProjectIndexingRuntime.ts";
import { ProjectIntelligenceSemantic } from "../semantic/ProjectIntelligenceSemantic.ts";
import { isSafeProjectSourcePath } from "../privacy/WorkspacePrivacy.ts";
import { rankProjectIntelligence } from "../query/ProjectIntelligenceRanking.ts";
import { ProjectContextQuery } from "../query/ProjectContextQuery.ts";
import {
  measureProjectContextResult,
  projectContextTokenBudget,
  projectContextResultFits,
} from "../query/ProjectContextBudget.ts";
import {
  intelligenceQueryError,
  projectIntelligencePage,
  intelligenceHash,
} from "./ProjectIntelligencePage.ts";
import { makeIntelligenceCache, publication, verifyPage } from "./ProjectIntelligenceIndex.ts";

type Caller = "turn" | "client" | "tool";
type Query = (
  input: ProjectIndexQueryInput,
  caller: Caller,
  local?: KnowledgeGraphRuntime["Service"],
) => Effect.Effect<ProjectIndexQueryResultV1, ProjectIndexOperationError>;
const advanced = new Set<string>(PROJECT_INTELLIGENCE_OPERATIONS);

function lightweightGraph(
  snapshot: KnowledgeGraphQueryResultV1,
  settings: ProjectIndexSettings,
): ProjectIntelligenceGraph {
  const nodes = new Map<string, ProjectIntelligenceNode>();
  const edges = new Map<string, ProjectIntelligenceEdge>();
  const allowed = (path: string) =>
    isSafeProjectSourcePath(path) && !isExcludedProjectPath(path, settings);
  for (const result of snapshot.results) {
    for (const node of result.nodes) {
      const path = node.source?.path;
      if (node.provenance !== "deterministic" || (path && !allowed(path))) continue;
      nodes.set(node.nodeId, {
        id: node.nodeId,
        kind: node.kind,
        label: node.label,
        ...(path ? { path } : {}),
        ...(node.source?.startLine ? { line: node.source.startLine } : {}),
        ...(node.language ? { language: node.language } : {}),
        provenance: "static",
        confidence: node.confidence,
        freshness: "unknown",
      });
    }
    const evidence = new Map(result.evidence.map((item) => [item.evidenceId, item]));
    for (const edge of result.edges) {
      if (
        edge.provenance !== "deterministic" ||
        !nodes.has(edge.sourceNodeId) ||
        !nodes.has(edge.targetNodeId)
      )
        continue;
      const proof = edge.evidenceIds.map((id) => evidence.get(id)).find((item) => item?.source);
      const path =
        proof?.source?.path ??
        nodes.get(edge.sourceNodeId)?.path ??
        nodes.get(edge.targetNodeId)?.path;
      if (!path || !allowed(path)) continue;
      edges.set(edge.edgeId, {
        source: edge.sourceNodeId,
        target: edge.targetNodeId,
        kind: edge.kind === "configures" ? "configured-by" : edge.kind,
        path,
        line: proof?.source?.startLine ?? 1,
        confidence: edge.confidence,
        provenance: edge.kind === "co-changes-with" ? "inferred" : "static",
        freshness: "unknown",
      });
    }
  }
  return {
    mode: "lightweight",
    revision: snapshot.revision,
    nodes: [...nodes.values()],
    edges: [...edges.values()],
    gaps: ["Lightweight graph. Compiler-confirmed calls and test coverage require full indexing."],
    truncated: snapshot.results.some((r) => r.truncated),
  };
}

const localGraph = Effect.fn("ProjectIntelligence.local")(function* (
  input: ProjectIndexQueryInput,
  settings: ProjectIndexSettings,
  local?: KnowledgeGraphRuntime["Service"],
) {
  if (!local || settings.lightweightEnabled === false)
    return yield* intelligenceQueryError(
      "disabled",
      "Enable Project Indexing or the lightweight graph for this workspace.",
    );
  const text = input.text?.trim();
  const queries: KnowledgeGraphQueryOperation[] = [];
  if (input.entityId && input.entityId.length <= 256) {
    const nodeId = KnowledgeGraphNodeId.make(input.entityId);
    queries.push({
      id: "neighbors",
      type: "neighbors",
      depth: 1,
      nodeId,
      direction: "both",
      limit: 100,
    });
  } else if (text) {
    queries.push({ id: "search", type: "search", text: text.slice(0, 1000), limit: 100 });
    if (input.operation === "task" || input.operation === "feature") {
      const terms = [...new Set(text.match(/[\p{L}\p{N}_.-]{4,}/gu))].sort(
        (a, b) => b.length - a.length,
      );
      for (const term of terms.slice(0, 4))
        if (term !== text)
          queries.push({
            id: "term-" + queries.length,
            type: "search",
            text: term.slice(0, 1000),
            limit: 10,
          });
    }
  } else queries.push({ id: "overview", type: "overview" });
  const result = yield* local
    .query({
      scope: {
        projectId: input.projectId,
        ...(input.threadId ? { threadId: input.threadId } : {}),
      },
      queries,
    })
    .pipe(
      Effect.mapError((error) =>
        intelligenceQueryError(
          error.code === "disabled" ? "disabled" : "store-unavailable",
          error.detail,
        ),
      ),
    );
  return lightweightGraph(result, settings);
});

export class ProjectIntelligence extends Context.Service<
  ProjectIntelligence,
  {
    readonly query: Query;
    readonly published: (
      resolved: ResolvedProjectIndexScope,
      gitRef?: string,
      text?: string,
    ) => Effect.Effect<Snapshot | undefined, ProjectIndexOperationError>;
    readonly onLifecycle: ProjectIndexLifecycle["Service"]["onLifecycle"];
  }
>()("t3/projectIndexing/integration/ProjectIntelligence") {}

const isProjectError = Schema.is(ProjectIndexOperationError);
const make = Effect.gen(function* () {
  const raw = yield* ProjectContextQuery;
  const bridge = yield* ProjectIndexingBridge;
  const settingsService = yield* ServerSettingsService;
  const semantics = yield* ProjectIntelligenceSemantic;
  const cache = yield* makeIntelligenceCache();
  const scope = yield* Scope.Scope;
  const workers = new Map<string, Fiber.Fiber<void>>();
  const read = Effect.fn("ProjectIntelligence.snapshot")(function* (
    resolved: ResolvedProjectIndexScope,
  ) {
    const settings = yield* settingsService.getSettings.pipe(
      Effect.mapError(() =>
        intelligenceQueryError("store-unavailable", "Project indexing settings unavailable."),
      ),
    );
    return yield* publication(resolved, settings.projectIndexingEnabled);
  });
  const onLifecycle: ProjectIndexLifecycle["Service"]["onLifecycle"] = Effect.fn(
    "ProjectIntelligence.lifecycle",
  )(function* ({ event, resolved, status }) {
    const id = resolved.scope.scopeId;
    const previous = workers.get(id);
    if (previous) yield* Fiber.interrupt(previous);
    workers.delete(id);
    cache.invalidate(resolved, event === "clear" || event === "disable" || event === "settings");
    if (event !== "published" && event !== "recover")
      yield* semantics.invalidate(resolved, event === "clear");
    if (
      ["clear", "disable", "pause", "cancel"].includes(event) ||
      !status.settings.enabled ||
      status.defaults?.enabled === false
    )
      return;
    const warm = Effect.gen(function* () {
      const pub = yield* read(resolved);
      if (!pub.revision || pub.paused) return;
      const snapshot = yield* cache.read(resolved, pub.revision, pub.settings);
      if (!pub.settings.enhanced) return;
      const live = yield* read(resolved);
      if (live.revision === pub.revision && !live.paused && live.settings.enhanced)
        yield* semantics.enrich(snapshot.graph, live.settings, resolved, undefined, true, false);
    }).pipe(Effect.catchCause(() => Effect.logDebug("Background project graph refresh stopped.")));
    workers.set(id, yield* warm.pipe(Effect.forkIn(scope)));
  });
  const query: Query = Effect.fn("ProjectIntelligence.query")(function* (input, caller, local) {
    const requested =
      input.includeGraph ||
      advanced.has(input.operation) ||
      (caller === "tool" &&
        input.includeGraph !== false &&
        !input.cursor &&
        (input.operation === "overview" || input.operation === "search")) ||
      input.cursor?.startsWith("pi4:");
    if (!requested) return yield* raw.query(input);
    const resolved = yield* bridge
      .resolveScope(input)
      .pipe(
        Effect.mapError((error) =>
          isProjectError(error)
            ? error
            : intelligenceQueryError("scope-mismatch", "Project checkout unavailable."),
        ),
      );
    const pub = yield* read(resolved);
    const { settings, revision } = pub;
    const budget = projectContextTokenBudget(input.maxTokens);
    const snapshot =
      revision === null
        ? undefined
        : yield* cache.read(
            resolved,
            revision,
            settings,
            input.gitRef ??
              (input.operation === "changes" || input.operation === "history" ? "HEAD" : undefined),
          );
    const graph = snapshot ? snapshot.graph : yield* localGraph(input, settings, local);
    if (!snapshot && graph.mode === "lightweight" && caller === "turn")
      return yield* intelligenceQueryError("disabled", "Full indexing is disabled.");
    const diagnostics =
      caller === "client" &&
      !input.scopes?.length &&
      input.operation === "overview" &&
      !input.entityId;
    const enhanced =
      snapshot && (settings.enhanced || diagnostics)
        ? yield* semantics.enrich(
            graph,
            settings,
            resolved,
            input.text,
            caller === "turn" && !pub.paused && !input.gitRef,
            diagnostics,
          )
        : graph;
    const { diagnostics: usage, ...safe } = enhanced;
    const ranked = rankProjectIntelligence(safe, input);
    const view =
      diagnostics && usage
        ? {
            ...ranked,
            diagnostics: { ...usage, nodeCount: graph.nodes.length, edgeCount: graph.edges.length },
          }
        : ranked;
    const staticContext =
      snapshot &&
      !input.cursor &&
      !input.entityId &&
      (input.operation === "task" || input.operation === "search") &&
      budget >= 3000
        ? yield* raw
            .query({ ...input, includeGraph: false, maxTokens: Math.floor(budget * 0.55) })
            .pipe(Effect.orElseSucceed(() => undefined))
        : undefined;
    const page = yield* projectIntelligencePage(input, resolved.scope, view, staticContext);
    const intelligence =
      snapshot && page.intelligence
        ? yield* verifyPage(
            snapshot,
            resolved.workspaceRoot,
            page.intelligence,
            !!input.includeStale,
          )
        : page.intelligence;
    const final = yield* read(resolved);
    if (
      final.revision !== revision ||
      intelligenceHash(final.settings) !== intelligenceHash(pub.settings)
    )
      return yield* intelligenceQueryError(
        "stale-revision",
        "The index changed. Retry the request without its cursor.",
      );
    const result = {
      ...page,
      ...(intelligence ? { intelligence } : {}),
      coverage: pub.coverage ?? page.coverage,
    };
    if (!projectContextResultFits(result, budget))
      return yield* intelligenceQueryError(
        "invalid-request",
        "Increase maxTokens to include project coverage.",
      );
    return measureProjectContextResult(result, budget);
  });
  const published: ProjectIntelligence["Service"]["published"] = Effect.fn(
    "ProjectIntelligence.published",
  )(function* (resolved, gitRef, text) {
    const pub = yield* read(resolved);
    if (pub.revision === null) return;
    const snapshot = yield* cache.read(resolved, pub.revision, pub.settings, gitRef);
    const graph = pub.settings.enhanced
      ? yield* semantics.enrich(snapshot.graph, pub.settings, resolved, text, false, false)
      : snapshot.graph;
    const { diagnostics: _private, ...safe } = graph;
    const final = yield* read(resolved);
    if (
      final.revision !== pub.revision ||
      intelligenceHash(final.settings) !== intelligenceHash(pub.settings)
    )
      return yield* intelligenceQueryError("stale-revision", "The index changed. Retry.");
    return { ...snapshot, graph: safe };
  });
  return ProjectIntelligence.of({ query, onLifecycle, published });
});
export const layer = Layer.effect(ProjectIntelligence, make);
export const lifecycleLayer = Layer.effect(
  ProjectIndexLifecycle,
  Effect.map(ProjectIntelligence, (service) => ({ onLifecycle: service.onLifecycle })),
);
export const turnQueryLayer = Layer.effect(
  ProjectContextQuery,
  Effect.map(ProjectIntelligence, (service) =>
    ProjectContextQuery.of({ query: (input) => service.query(input, "turn") }),
  ),
);
export const toolQueryLayer = Layer.effect(
  ProjectContextQuery,
  Effect.gen(function* () {
    const local = yield* KnowledgeGraphRuntime;
    const service = yield* ProjectIntelligence;
    return ProjectContextQuery.of({ query: (input) => service.query(input, "tool", local) });
  }),
);
