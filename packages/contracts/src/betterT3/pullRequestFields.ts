import * as Schema from "effect/Schema";
import { PositiveInt, TrimmedNonEmptyString } from "../baseSchemas.ts";

export const BetterT3PullRequestCheckFields = {
  stage: Schema.optional(TrimmedNonEmptyString),
  statusLabel: Schema.optional(TrimmedNonEmptyString),
  /** Refines pending without changing the rollup or breaking older clients. */
  pendingState: Schema.optional(Schema.Literals(["queued", "running"])),
  /** Present only for jobs whose output can be read inside the client. */
  logId: Schema.optional(PositiveInt),
};
