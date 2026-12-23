import {
  type PullRequestCheckLog,
  type PullRequestCheckLogInput,
  PullRequestOperationError,
  type PullRequestRef,
} from "@t3tools/contracts";
import type { PullRequestProviderError } from "@t3tools/source-control-core/server/PullRequestProvider";
import * as Effect from "effect/Effect";

import type { PullRequestError, SupportedProject } from "../pullRequest/PullRequestService.ts";

export type CheckLog = (
  input: PullRequestCheckLogInput,
) => Effect.Effect<PullRequestCheckLog, PullRequestError>;

export const make = (upstream: {
  readonly requireProject: (
    ref: PullRequestRef,
  ) => Effect.Effect<SupportedProject, PullRequestError>;
  readonly toPullRequestError: (
    operation: string,
  ) => (error: PullRequestProviderError) => PullRequestError;
}) =>
  Effect.fn("PullRequestService.checkLog")(function* (input: PullRequestCheckLogInput) {
    const project = yield* upstream.requireProject(input);
    if (!project.api.getCheckLog) {
      return yield* new PullRequestOperationError({
        operation: "checkLog",
        detail: "This host cannot show job logs inside the app.",
      });
    }
    return yield* project.api
      .getCheckLog({
        cwd: project.project.workspaceRoot,
        repository: project.repository,
        host: project.host,
        number: input.number,
        checkId: input.checkId,
      })
      .pipe(Effect.mapError(upstream.toPullRequestError("checkLog")));
  });
