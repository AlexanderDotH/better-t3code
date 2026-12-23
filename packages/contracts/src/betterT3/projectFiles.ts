import * as Schema from "effect/Schema";
import { TrimmedNonEmptyString } from "../baseSchemas.ts";

export class ProjectWriteConflictError extends Schema.TaggedError<ProjectWriteConflictError>()(
  "ProjectWriteConflictError",
  {
    cwd: TrimmedNonEmptyString,
    relativePath: TrimmedNonEmptyString,
    expectedRevision: TrimmedNonEmptyString,
    actualRevision: Schema.NullOr(TrimmedNonEmptyString),
  },
) {
  override get message(): string {
    return `Workspace file '${this.relativePath}' changed before it could be saved in '${this.cwd}'.`;
  }
}
