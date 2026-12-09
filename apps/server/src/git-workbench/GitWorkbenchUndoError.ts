import * as Schema from "effect/Schema";

export class GitWorkbenchUndoError extends Schema.TaggedError<GitWorkbenchUndoError>()(
  "GitWorkbenchUndoError",
  {
    operation: Schema.Literals(["capture", "delete", "list", "restore"]),
    cwd: Schema.String,
    detail: Schema.String,
    cause: Schema.optional(Schema.Defect()),
  },
) {}
