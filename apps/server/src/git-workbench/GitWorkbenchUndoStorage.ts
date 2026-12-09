import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { GitWorkbenchUndoSnapshot } from "./GitWorkbenchUndoService.ts";

export class GitWorkbenchUndoStorageError extends Schema.TaggedError<GitWorkbenchUndoStorageError>()(
  "GitWorkbenchUndoStorageError",
  {
    operation: Schema.Literals(["get", "insert", "list", "remove"]),
    detail: Schema.String,
    cause: Schema.optional(Schema.Defect()),
  },
) {}

export class GitWorkbenchUndoStorage extends Context.Service<
  GitWorkbenchUndoStorage,
  {
    readonly insert: (
      snapshot: GitWorkbenchUndoSnapshot,
    ) => Effect.Effect<void, GitWorkbenchUndoStorageError>;
    readonly get: (
      cwd: string,
      id: string,
    ) => Effect.Effect<GitWorkbenchUndoSnapshot | null, GitWorkbenchUndoStorageError>;
    readonly list: (
      cwd: string,
    ) => Effect.Effect<readonly GitWorkbenchUndoSnapshot[], GitWorkbenchUndoStorageError>;
    readonly remove: (cwd: string, id: string) => Effect.Effect<void, GitWorkbenchUndoStorageError>;
  }
>()("t3/git-workbench/GitWorkbenchUndoStorage") {}
