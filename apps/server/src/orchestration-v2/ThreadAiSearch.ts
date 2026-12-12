import {
  IsoDateTime,
  ThreadAiSearchError,
  ThreadId,
  type ThreadAiSearchInput,
  type ThreadAiSearchMatch,
  type ThreadAiSearchUpdate,
} from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../config.ts";
import { ServerSettingsService } from "../serverSettings.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import { ProjectStoreV2 } from "./ProjectStore.ts";
import * as ThreadSearch from "./ThreadSearch.ts";

type Progress = Extract<ThreadAiSearchUpdate, { readonly _tag: "progress" }>;
type Result = Extract<ThreadAiSearchUpdate, { readonly _tag: "result" }>;

export class ThreadAiSearch extends Context.Service<
  ThreadAiSearch,
  {
    /**
     * Threads matching a description in the user's words: the text model turns it into keyword
     * searches, the thread search runs them, and the model ranks what they found. Without a
     * usable model it returns the keyword matches and says why in `skipped`.
     */
    readonly search: (
      input: ThreadAiSearchInput,
      onProgress?: (progress: Progress) => Effect.Effect<void>,
    ) => Effect.Effect<Result, ThreadAiSearchError>;
    /** `search` as progress updates, then its result. */
    readonly searchStream: (
      input: ThreadAiSearchInput,
    ) => Stream.Stream<ThreadAiSearchUpdate, ThreadAiSearchError>;
  }
>()("t3/orchestration-v2/ThreadAiSearch") {}

const MAX_QUERIES = 6;
const QUERY_MAX_LENGTH = 80;
const HITS_PER_QUERY = 12;
const CANDIDATE_LIMIT = 30;
const RESULT_LIMIT = 8;
const REASON_MAX_LENGTH = 200;
const DETAIL_MAX_LENGTH = 300;

const clip = (text: string, max: number) => {
  const chars = Array.from(text.replace(/\s+/g, " ").trim());
  return chars.length <= max ? chars.join("") : `${chars.slice(0, max - 1).join("")}…`;
};

/** The model's queries, cleaned: short, distinct, and searchable. */
function normalizeThreadSearchQueries(queries: ReadonlyArray<string>): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of queries) {
    const query = clip(raw, QUERY_MAX_LENGTH);
    const key = query.toLowerCase();
    if (query.length < 2 || seen.has(key)) continue;
    seen.add(key);
    result.push(query);
    if (result.length === MAX_QUERIES) break;
  }
  return result;
}

/** Without a model: each longer word of the description as its own query, else all of it. */
function fallbackThreadSearchQueries(description: string): string[] {
  const words = description.split(/[^\p{L}\p{N}_.\-/]+/u).filter((word) => word.length >= 4);
  return normalizeThreadSearchQueries(words.length > 0 ? words : [description]);
}

interface Candidate {
  readonly hit: ThreadSearch.ThreadSearchHit;
  readonly queryHits: number;
  readonly firstSeen: number;
}

/**
 * One candidate per thread from every query's hits, a message snippet kept over a title match,
 * ordered by how many queries found the thread, then by when it was first found.
 */
function mergeThreadSearchCandidates(
  hitsByQuery: ReadonlyArray<ReadonlyArray<ThreadSearch.ThreadSearchHit>>,
  limit = CANDIDATE_LIMIT,
): ReadonlyArray<ThreadSearch.ThreadSearchHit> {
  const byThread = new Map<ThreadId, Candidate>();
  let order = 0;
  for (const hits of hitsByQuery) {
    const seenThisQuery = new Set<ThreadId>();
    for (const hit of hits) {
      if (seenThisQuery.has(hit.threadId)) continue;
      seenThisQuery.add(hit.threadId);
      const current = byThread.get(hit.threadId);
      if (current === undefined) {
        byThread.set(hit.threadId, { hit, queryHits: 1, firstSeen: order++ });
        continue;
      }
      byThread.set(hit.threadId, {
        ...current,
        hit: current.hit.snippet === undefined && hit.snippet !== undefined ? hit : current.hit,
        queryHits: current.queryHits + 1,
      });
    }
  }
  return [...byThread.values()]
    .toSorted((left, right) => right.queryHits - left.queryHits || left.firstSeen - right.firstSeen)
    .slice(0, limit)
    .map((candidate) => candidate.hit);
}

/** The model's picks that name a candidate, once each, in its order. */
function validateThreadSearchRanking(
  ranking: ReadonlyArray<{ readonly id: string; readonly reason: string }>,
  candidateIds: ReadonlyMap<string, ThreadId>,
): ReadonlyArray<{ readonly threadId: ThreadId; readonly reason: string }> {
  const picked = new Set<ThreadId>();
  const result: Array<{ readonly threadId: ThreadId; readonly reason: string }> = [];
  for (const entry of ranking) {
    const threadId = candidateIds.get(entry.id.trim());
    if (threadId === undefined || picked.has(threadId)) continue;
    picked.add(threadId);
    result.push({ threadId, reason: clip(entry.reason, REASON_MAX_LENGTH) });
    if (result.length === RESULT_LIMIT) break;
  }
  return result;
}

const UpdatedAtRow = Schema.Struct({ threadId: ThreadId, updatedAt: Schema.NullOr(IsoDateTime) });

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const threadSearch = yield* ThreadSearch.ThreadSearch;
  const textGeneration = yield* TextGeneration.TextGeneration;
  const serverSettings = yield* ServerSettingsService;
  const projects = yield* ProjectStoreV2;
  const { cwd } = yield* ServerConfig.ServerConfig;

  const updatedAtRows = SqlSchema.findAll({
    Request: Schema.Struct({ threadIds: Schema.fromJsonString(Schema.Array(Schema.String)) }),
    Result: UpdatedAtRow,
    execute: ({ threadIds }) => sql`
      SELECT thread_id AS "threadId", updated_at AS "updatedAt"
      FROM orchestration_v2_projection_threads
      WHERE thread_id IN (SELECT value FROM json_each(${threadIds}))
    `,
  });

  const failed = (message: string) => (cause: unknown) =>
    new ThreadAiSearchError({ message, cause });

  const search: ThreadAiSearch["Service"]["search"] = Effect.fn("ThreadAiSearch.search")(function* (
    input,
    onProgress = () => Effect.void,
  ) {
    const description = input.description.trim();
    const today = DateTime.formatIso(yield* DateTime.now).slice(0, 10);
    const settings = yield* serverSettings.getSettings.pipe(
      Effect.mapError(failed("Could not read the text generation settings.")),
    );
    const modelSelection = settings.textGenerationModelSelection;
    let skipped: NonNullable<Result["skipped"]> | undefined;

    yield* onProgress({ _tag: "progress", stage: "planning" });
    const planned = textGeneration.planThreadSearch
      ? yield* textGeneration
          .planThreadSearch({ cwd, description, today, modelSelection })
          .pipe(Effect.result)
      : null;
    let queries =
      planned?._tag === "Success" ? normalizeThreadSearchQueries(planned.success.queries) : [];
    if (planned?._tag !== "Success" || queries.length === 0) {
      skipped = {
        stage: "planning",
        detail: clip(
          planned?._tag === "Failure"
            ? planned.failure.detail
            : planned === null
              ? "This server cannot run the AI step."
              : "The model returned no search terms.",
          DETAIL_MAX_LENGTH,
        ),
      };
      queries = fallbackThreadSearchQueries(description);
    }

    yield* onProgress({ _tag: "progress", stage: "searching", queries });
    const hitsByQuery = yield* Effect.forEach(queries, (query) =>
      threadSearch
        .searchThreads({ query, limit: HITS_PER_QUERY })
        .pipe(Effect.map((result) => result.matches)),
    ).pipe(Effect.mapError(failed("Thread search failed.")));
    const candidates = mergeThreadSearchCandidates(hitsByQuery);
    const skippedField = () => (skipped === undefined ? {} : { skipped });
    if (candidates.length === 0) {
      return { _tag: "result", queries, matches: [], ...skippedField() };
    }

    const [updatedAt, projectTitles] = yield* Effect.all([
      updatedAtRows({ threadIds: candidates.map((hit) => hit.threadId) }).pipe(
        (effect) => sql.withTransaction(effect),
        NodeSqliteClient.readOnly,
        Effect.map((rows) => new Map(rows.map((row) => [row.threadId, row.updatedAt] as const))),
      ),
      projects
        .listShells({ projectIds: [...new Set(candidates.map((hit) => hit.projectId))] })
        .pipe(
          Effect.map((shells) => new Map(shells.map((shell) => [shell.id, shell.title] as const))),
        ),
    ]).pipe(Effect.mapError(failed("Could not read the matching threads.")));

    const toMatch = (hit: ThreadSearch.ThreadSearchHit, reason?: string): ThreadAiSearchMatch => ({
      threadId: hit.threadId,
      projectId: hit.projectId,
      title: hit.title,
      updatedAt: updatedAt.get(hit.threadId) ?? null,
      source: hit.source,
      ...(hit.snippet === undefined ? {} : { snippet: hit.snippet }),
      ...(reason === undefined ? {} : { reason }),
    });
    const keywordResult: Result = {
      _tag: "result",
      queries,
      matches: candidates.slice(0, RESULT_LIMIT).map((hit) => toMatch(hit)),
      ...skippedField(),
    };
    if (skipped !== undefined || !textGeneration.rankThreadSearch) {
      return skipped === undefined
        ? {
            ...keywordResult,
            skipped: { stage: "ranking", detail: "This server cannot run the AI step." },
          }
        : keywordResult;
    }

    yield* onProgress({ _tag: "progress", stage: "ranking", queries });
    const candidateIds = new Map(candidates.map((hit, index) => [`t${index + 1}`, hit] as const));
    const ranked = yield* textGeneration
      .rankThreadSearch({
        cwd,
        description,
        today,
        modelSelection,
        candidates: [...candidateIds].map(([id, hit]) => ({
          id,
          title: hit.title,
          project: projectTitles.get(hit.projectId) ?? "",
          updatedAt: updatedAt.get(hit.threadId) ?? null,
          snippet: hit.snippet ?? null,
        })),
      })
      .pipe(Effect.result);
    if (ranked._tag === "Failure") {
      return {
        ...keywordResult,
        skipped: { stage: "ranking", detail: clip(ranked.failure.detail, DETAIL_MAX_LENGTH) },
      };
    }
    const hitByThread = new Map(candidates.map((hit) => [hit.threadId, hit] as const));
    const picks = validateThreadSearchRanking(
      ranked.success.matches,
      new Map([...candidateIds].map(([id, hit]) => [id, hit.threadId] as const)),
    );
    return {
      _tag: "result",
      queries,
      matches: picks.map(({ threadId, reason }) => toMatch(hitByThread.get(threadId)!, reason)),
    };
  });

  const searchStream: ThreadAiSearch["Service"]["searchStream"] = (input) =>
    Stream.callback<ThreadAiSearchUpdate, ThreadAiSearchError>((queue) =>
      search(input, (progress) => Queue.offer(queue, progress).pipe(Effect.asVoid)).pipe(
        Effect.matchCauseEffect({
          onFailure: (cause) => Queue.failCause(queue, cause),
          onSuccess: (result) =>
            Queue.offer(queue, result).pipe(Effect.andThen(Queue.end(queue)), Effect.asVoid),
        }),
      ),
    );

  return ThreadAiSearch.of({ search, searchStream });
});

export const layer = Layer.effect(ThreadAiSearch, make);
