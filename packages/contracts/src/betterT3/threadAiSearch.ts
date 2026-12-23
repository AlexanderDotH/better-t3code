import * as Schema from "effect/Schema";
import {
  IsoDateTime,
  ProjectId,
  ThreadId,
  TrimmedNonEmptyString,
  TrimmedString,
} from "../baseSchemas.ts";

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
