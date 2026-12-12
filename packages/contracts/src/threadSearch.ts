import * as Schema from "effect/Schema";

import {
  IsoDateTime,
  MessageId,
  ProjectId,
  ThreadId,
  TrimmedNonEmptyString,
  TrimmedString,
} from "./baseSchemas.ts";

export const OrchestrationThreadSearchSource = Schema.Literals(["user", "assistant"]);
export type OrchestrationThreadSearchSource = typeof OrchestrationThreadSearchSource.Type;

/** Longer queries are cut to this before they are sent. */
export const THREAD_SEARCH_QUERY_MAX_LENGTH = 200;

// The server's SQLite client is synchronous and single-connection. Bound both
// scan input and response size so a search cannot monopolize that connection.
export const OrchestrationSearchThreadsInput = Schema.Struct({
  query: TrimmedString.check(
    Schema.isMinLength(2),
    Schema.isMaxLength(THREAD_SEARCH_QUERY_MAX_LENGTH),
  ),
  limit: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 50 }))),
});
export type OrchestrationSearchThreadsInput = typeof OrchestrationSearchThreadsInput.Type;

export const OrchestrationThreadSearchMatch = Schema.Struct({
  threadId: ThreadId,
  projectId: ProjectId,
  source: OrchestrationThreadSearchSource,
  snippet: Schema.String.check(Schema.isMaxLength(240)),
  messageCreatedAt: Schema.NullOr(IsoDateTime),
  /**
   * How well the message matches: 1 for whole words, 0.8 when a word only
   * starts one, 0.3 when one only appears inside words, 0.25 more when the
   * words are written together as typed, else 0.1 more when they are near.
   * Older servers omit it.
   */
  quality: Schema.optionalKey(Schema.Finite),
  /** How many of the thread's newest messages match. Older servers omit it. */
  hits: Schema.optionalKey(Schema.Int),
  /** The message the snippet is from. Older servers omit it. */
  messageId: Schema.optionalKey(MessageId),
});
export type OrchestrationThreadSearchMatch = typeof OrchestrationThreadSearchMatch.Type;

export const OrchestrationSearchThreadsResult = Schema.Struct({
  matches: Schema.Array(OrchestrationThreadSearchMatch),
});
export type OrchestrationSearchThreadsResult = typeof OrchestrationSearchThreadsResult.Type;

export class OrchestrationSearchThreadsError extends Schema.TaggedError<OrchestrationSearchThreadsError>()(
  "OrchestrationSearchThreadsError",
  {
    message: TrimmedNonEmptyString,
    cause: Schema.optional(Schema.Defect()),
  },
) {}

export const THREAD_AI_SEARCH_DESCRIPTION_MAX_LENGTH = 500;

/** A description of a thread in the user's words, which the server's text model searches for. */
export const ThreadAiSearchInput = Schema.Struct({
  description: TrimmedString.check(
    Schema.isMinLength(2),
    Schema.isMaxLength(THREAD_AI_SEARCH_DESCRIPTION_MAX_LENGTH),
  ),
});
export type ThreadAiSearchInput = typeof ThreadAiSearchInput.Type;

export const ThreadAiSearchMatch = Schema.Struct({
  threadId: ThreadId,
  projectId: ProjectId,
  title: Schema.String,
  /** When the thread last changed, for threads the client's shell does not hold. */
  updatedAt: Schema.NullOr(IsoDateTime),
  source: Schema.Literals(["title", "user", "assistant"]),
  snippet: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(240))),
  /** Why the model picked the thread; absent when the AI step was skipped. */
  reason: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(200))),
});
export type ThreadAiSearchMatch = typeof ThreadAiSearchMatch.Type;

/**
 * Progress, then one result. A result without `skipped` is in the model's order; with it, the
 * keyword matches in their own order, and `skipped` says why the model was not used.
 */
export const ThreadAiSearchUpdate = Schema.Union([
  Schema.TaggedStruct("progress", {
    stage: Schema.Literals(["planning", "searching", "ranking"]),
    queries: Schema.optionalKey(Schema.Array(Schema.String)),
  }),
  Schema.TaggedStruct("result", {
    queries: Schema.Array(Schema.String),
    matches: Schema.Array(ThreadAiSearchMatch),
    skipped: Schema.optionalKey(
      Schema.Struct({
        stage: Schema.Literals(["planning", "ranking"]),
        detail: Schema.String.check(Schema.isMaxLength(300)),
      }),
    ),
  }),
]);
export type ThreadAiSearchUpdate = typeof ThreadAiSearchUpdate.Type;

export class ThreadAiSearchError extends Schema.TaggedError<ThreadAiSearchError>()(
  "ThreadAiSearchError",
  {
    message: TrimmedNonEmptyString,
    cause: Schema.optional(Schema.Defect()),
  },
) {}
