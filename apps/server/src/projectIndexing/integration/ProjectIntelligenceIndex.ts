import {
  DEFAULT_PROJECT_INDEX_SETTINGS,
  type ProjectIndexSettings,
  type ProjectIndexCoverageV1,
  type ProjectIntelligenceGraph,
  type ProjectIndexOperationError,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Semaphore from "effect/Semaphore";
import { readProjectHistory } from "../extraction/ProjectRelationshipHistory.ts";
import {
  analyzeProjectRelationships,
  ProjectRelationshipMemo,
} from "../extraction/ProjectRelationships.ts";
import { openExistingKnowledgeKvStore } from "../persistence/KnowledgeStoreKv.ts";
import type { KnowledgeRecordMap, KnowledgePage } from "../persistence/KnowledgeStoreTypes.ts";
import type { ProjectContextReader } from "../query/ProjectContextSources.ts";
import { isSafeProjectSourcePath, hashProjectSourceFile } from "../privacy/WorkspacePrivacy.ts";
import { isExcludedProjectPath } from "../runtime/ProjectIndexPathSettings.ts";
import type { ResolvedProjectIndexScope } from "../runtime/ProjectIndexingBridge.ts";
import { intelligenceHash, intelligenceQueryError } from "./ProjectIntelligencePage.ts";

export interface Publication {
  readonly revision: number | null;
  readonly settings: ProjectIndexSettings;
  readonly coverage: ProjectIndexCoverageV1 | null;
  readonly paused: boolean;
}

const storeError = () =>
  intelligenceQueryError("store-unavailable", "The published project index could not be read.");
export const publication = Effect.fn("ProjectIntelligence.publication")(function* (
  resolved: ResolvedProjectIndexScope,
  master: boolean,
): Effect.fn.Return<Publication, ProjectIndexOperationError> {
  const snapshot = yield* Effect.scoped(
    Effect.gen(function* () {
      const db = yield* openExistingKnowledgeKvStore(resolved);
      if (!db) return null;
      const state = yield* db.getState();
      const revision = state?.publishedRevision;
      const published =
        master &&
        state?.settings.enabled &&
        revision != null &&
        (yield* db.isStaticRevision(revision));
      return state && { state, revision: published ? revision : null };
    }),
  ).pipe(Effect.mapError(storeError));
  if (snapshot && snapshot.state.workspaceId !== resolved.scope.workspaceFingerprint)
    return yield* intelligenceQueryError(
      "scope-mismatch",
      "This revision belongs to another workspace.",
    );
  return {
    settings: snapshot?.state.settings ?? DEFAULT_PROJECT_INDEX_SETTINGS,
    revision: snapshot?.revision ?? null,
    coverage: snapshot?.state.coverage ?? null,
    paused: snapshot?.state.status === "paused" || snapshot?.state.status === "cancelled",
  };
});

function records<K extends keyof KnowledgeRecordMap>(
  reader: ProjectContextReader,
  revision: number,
  kind: K,
  cap: number,
) {
  return Effect.gen(function* () {
    const values: KnowledgeRecordMap[K][] = [];
    let cursor: string | null = null;
    do {
      const page: KnowledgePage<KnowledgeRecordMap[K]> = yield* reader.listRecords({
        revision,
        kind,
        limit: Math.min(cap - values.length, 200),
        ...(cursor === null ? {} : { afterId: cursor }),
      });
      values.push(...page.items);
      cursor = page.nextCursor;
    } while (cursor !== null && values.length < cap);
    return { values, truncated: cursor !== null };
  });
}

export interface Snapshot {
  readonly graph: ProjectIntelligenceGraph;
  readonly fingerprints: ReadonlyMap<string, string>;
}
const buildIntelligenceIndex = Effect.fn("ProjectIntelligence.build")(function* (
  resolved: ResolvedProjectIndexScope,
  revision: number,
  settings: ProjectIndexSettings,
  memo: ProjectRelationshipMemo,
): Effect.fn.Return<Snapshot, ProjectIndexOperationError> {
  const snapshot = yield* Effect.scoped(
    Effect.gen(function* () {
      const reader = yield* openExistingKnowledgeKvStore(resolved);
      if (!reader) return;
      const state = yield* reader.getState();
      if (
        state?.workspaceId !== resolved.scope.workspaceFingerprint ||
        !state.settings.enabled ||
        state.publishedRevision !== revision
      )
        return;
      const files = yield* records(reader, revision, "files", 100_000);
      const entities = yield* records(reader, revision, "entities", 250_000);
      const imports = yield* records(reader, revision, "imports", 200_000);
      const callsites = yield* records(reader, revision, "callsites", 250_000);
      const gaps = yield* records(reader, revision, "gaps", 128);
      if ((yield* reader.getState())?.publishedRevision !== revision) return;
      return { files, entities, imports, callsites, gaps };
    }),
  ).pipe(Effect.mapError(storeError));
  if (!snapshot)
    return yield* intelligenceQueryError(
      "stale-revision",
      "The index changed during analysis. Retry the query.",
    );
  const files = snapshot.files.values
    .filter(
      (file) =>
        file.status === "indexed" &&
        isSafeProjectSourcePath(file.path) &&
        !isExcludedProjectPath(file.path, settings),
    )
    .map((file) => ({
      path: file.path,
      hash: file.contentHash,
      language: file.language,
      bytes: file.bytes,
    }));
  const fingerprints = new Map(files.map((file) => [file.path, file.hash]));
  const valid = (record: { filePath: string; sourceHash: string }) =>
    fingerprints.get(record.filePath) === record.sourceHash;
  const graph = yield* Effect.tryPromise({
    try: (signal) =>
      analyzeProjectRelationships({
        cwd: resolved.workspaceRoot,
        revision,
        files,
        signal,
        entities: snapshot.entities.values.filter(valid),
        imports: snapshot.imports.values.filter(valid),
        callsites: snapshot.callsites.values.filter(valid),
        excludedPaths: settings.excludedPaths ?? [],
        excludedFileTypes: settings.excludedFileTypes ?? [],
        memo,
        includeHistory: settings.includeHistory !== false,
        includeTests: settings.includeTests !== false,
        includeConventions: settings.includeConventions !== false,
      }),
    catch: storeError,
  });
  const clipped = Object.values(snapshot).some((part) => part.truncated);
  const gaps = snapshot.gaps.values
    .filter((g) => !g.filePath || fingerprints.has(g.filePath))
    .map((g) => (g.filePath ? g.filePath + " · " + g.kind : g.kind));
  return {
    fingerprints,
    graph: {
      ...graph,
      truncated: graph.truncated || clipped,
      gaps: [...new Set([...graph.gaps, ...gaps])],
    },
  };
});

// Validate just the returned evidence. Rereading the entire project during a turn would starve the agent.
export const verifyPage = Effect.fn("ProjectIntelligence.verifyPage")(function* (
  snapshot: Snapshot,
  workspaceRoot: string,
  page: ProjectIntelligenceGraph,
  includeStale: boolean,
) {
  const paths = new Set([
    ...page.nodes.flatMap((n) => (n.path ? [n.path] : [])),
    ...page.edges.map((e) => e.path),
  ]);
  const stale = new Set<string>();
  yield* Effect.forEach(
    paths,
    (path) =>
      Effect.gen(function* () {
        const expected = snapshot.fingerprints.get(path);
        if (expected === undefined) return;
        const hash = yield* hashProjectSourceFile(workspaceRoot, path).pipe(
          Effect.orElseSucceed(() => ""),
        );
        if (hash !== expected) stale.add(path);
      }),
    { concurrency: 4, discard: true },
  );
  if (!stale.size) return page;
  const affected = new Set(page.nodes.filter((n) => n.path && stale.has(n.path)).map((n) => n.id));
  const nodes = page.nodes
    .filter((n) => includeStale || !affected.has(n.id))
    .map((n) => (affected.has(n.id) ? { ...n, freshness: "stale" as const } : n));
  const edges = page.edges.flatMap((e) =>
    stale.has(e.path) || affected.has(e.source) || affected.has(e.target)
      ? includeStale
        ? [{ ...e, freshness: "stale" as const }]
        : []
      : [e],
  );
  return {
    ...page,
    nodes,
    edges,
    truncated: true,
    gaps: ["Files changed since publication. Refresh the project index.", ...page.gaps],
  };
});

// A Git comparison can change independently of the published revision. Reuse its
// compiler facts and read only Git metadata when the user changes the comparison.
const withChanges = Effect.fn("ProjectIntelligence.withChanges")(function* (
  snapshot: Snapshot,
  cwd: string,
  gitRef: string,
) {
  const gaps: string[] = [];
  const { changed } = yield* Effect.tryPromise({
    try: (signal) =>
      readProjectHistory(
        { cwd, gitRef, signal, includeHistory: false },
        (path) => snapshot.fingerprints.has(path),
        (message) => {
          gaps.push(message);
        },
      ),
    catch: storeError,
  });
  const graph = snapshot.graph;
  const nodes = graph.nodes.map((node) => {
    if (!node.path || !node.id.startsWith("file:")) return node;
    const value = changed.has(node.path);
    return value === !!node.changed ? node : { ...node, changed: value };
  });
  return { ...snapshot, graph: { ...graph, nodes, gaps: [...new Set([...gaps, ...graph.gaps])] } };
});

export const makeIntelligenceCache = Effect.fn("ProjectIntelligence.cache")(function* () {
  const cache = new Map<
    string,
    { key: string; read: Effect.Effect<Snapshot, ProjectIndexOperationError> }
  >();
  const memos = new Map<string, ProjectRelationshipMemo>();
  const slots = yield* Semaphore.make(2);
  const invalidate = (resolved: ResolvedProjectIndexScope, clear = false) => {
    const id = resolved.scope.scopeId;
    cache.delete(id);
    if (clear) memos.delete(id);
  };
  const read = Effect.fn("ProjectIntelligence.read")(function* (
    resolved: ResolvedProjectIndexScope,
    revision: number,
    settings: ProjectIndexSettings,
    gitRef?: string,
  ) {
    const id = resolved.scope.scopeId;
    const key = intelligenceHash([resolved.scope.workspaceFingerprint, revision, settings]);
    const entry = cache.get(id);
    if (entry?.key === key) {
      const loaded = yield* entry.read;
      return gitRef ? yield* withChanges(loaded, resolved.workspaceRoot, gitRef) : loaded;
    }
    const memo = memos.get(id) ?? new ProjectRelationshipMemo();
    if (!memos.has(id) && memos.size >= 4) memos.delete(memos.keys().next().value!);
    memos.set(id, memo);
    const load = yield* Effect.cached(
      buildIntelligenceIndex(resolved, revision, settings, memo).pipe(
        slots.withPermits(1),
        Effect.onError(() =>
          Effect.sync(() => {
            if (cache.get(id)?.key === key) cache.delete(id);
          }),
        ),
      ),
    );
    if (cache.size >= 4 && !entry) cache.delete(cache.keys().next().value!);
    cache.set(id, { key, read: load });
    const snapshot = yield* load;
    return gitRef ? yield* withChanges(snapshot, resolved.workspaceRoot, gitRef) : snapshot;
  });
  return { read, invalidate };
});
