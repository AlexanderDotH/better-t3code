import { Schema } from "effect";
import { ThreadId, TrimmedNonEmptyString } from "../baseSchemas.ts";
import { PickedElementPayloadSchema, PreviewAnnotationRectSchema } from "../ipc.ts";
import { PREVIEW_TITLE_MAX_LENGTH, PREVIEW_URL_MAX_LENGTH, PreviewTabId } from "../preview.ts";

const Url = TrimmedNonEmptyString.check(Schema.isMaxLength(PREVIEW_URL_MAX_LENGTH));
const Title = Schema.String.check(Schema.isMaxLength(PREVIEW_TITLE_MAX_LENGTH));

export const PreviewNavigateInput = Schema.Struct({
  threadId: ThreadId,
  tabId: PreviewTabId,
  url: Url,
  resolvedTitle: Schema.optional(Title),
});
export type PreviewNavigateInput = typeof PreviewNavigateInput.Type;

export const PreviewRefreshInput = Schema.Struct({
  threadId: ThreadId,
  tabId: PreviewTabId,
});
export type PreviewRefreshInput = typeof PreviewRefreshInput.Type;

export const PreviewPickElementInput = Schema.Struct({
  threadId: ThreadId,
  tabId: PreviewTabId,
  x: Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)),
  y: Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)),
});
export type PreviewPickElementInput = typeof PreviewPickElementInput.Type;

export const PreviewPickElementResult = Schema.NullOr(
  Schema.Struct({
    element: PickedElementPayloadSchema,
    rect: PreviewAnnotationRectSchema,
  }),
);
export type PreviewPickElementResult = typeof PreviewPickElementResult.Type;

export class PreviewPickElementError extends Schema.TaggedError<PreviewPickElementError>()(
  "PreviewPickElementError",
  { threadId: ThreadId, tabId: PreviewTabId, cause: Schema.Defect() },
) {
  override get message(): string {
    return "The browser element could not be picked. Try again or annotate the screenshot.";
  }
}
