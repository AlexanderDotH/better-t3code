import {
  PULL_REQUEST_CHECK_LOG_MAX_BYTES,
  type PullRequestCheckLog,
  SourceControlProviderKind,
  VcsProcessExitError,
} from "@t3tools/contracts";
import {
  type ProviderCheck,
  type PullRequestProviderApi,
  PullRequestProviderError,
} from "@t3tools/source-control-core/server/PullRequestProvider";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import type { GitLabCli, GitLabCliError } from "../server/GitLabCli.ts";
import { readableGitLabJobTrace } from "../server/gitLabJobTrace.ts";
import type { GitLabMergeRequestDetail } from "../server/gitLabMergeRequestJson.ts";
import {
  decodePipelineJobDetailJson,
  decodePipelineJobsJson,
  type GitLabPipelineJob,
  pipelineJobChecks,
} from "../server/gitLabPipelineJobs.ts";
import type {
  GitLabMergeRequestReadError,
  GitLabPullRequestCli,
  GitLabPullRequestCliError,
} from "../server/GitLabPullRequestCli.ts";

/** GitLab's `per_page` limit. */
const MAX_PAGE_SIZE = 100;
const MAX_PIPELINE_JOB_PAGES = 50;
const isVcsProcessExitError = Schema.is(VcsProcessExitError);

interface RepositoryRef {
  readonly cwd: string;
  readonly host?: string | undefined;
  readonly repository: string;
}

export interface BetterT3GitLabJobs {
  readonly getJobLog: (
    input: RepositoryRef & { readonly pipelineId: number; readonly jobId: number },
  ) => Effect.Effect<PullRequestCheckLog, GitLabPullRequestCliError>;
  /** One check per job, for a pipeline whose stages name no job log. Null keeps the stages. */
  readonly pipelineChecks: (
    input: RepositoryRef & { readonly pipelineChecks?: boolean },
    pipeline: NonNullable<GitLabMergeRequestDetail["headPipeline"]>,
    stages: ReadonlyArray<ProviderCheck> | null,
  ) => Effect.Effect<ReadonlyArray<ProviderCheck> | null, GitLabPullRequestCliError>;
}

export function betterT3GitLabJobs(gitlab: {
  readonly api: (input: {
    readonly cwd: string;
    readonly host?: string | undefined;
    readonly path: string;
    readonly maxOutputBytes?: number;
    readonly timeoutMs?: number;
    readonly outputMode?: "tail";
  }) => Effect.Effect<Effect.Success<ReturnType<GitLabCli["Service"]["execute"]>>, GitLabCliError>;
  readonly orWhenUnanswered: <A>(
    read: Effect.Effect<A, GitLabPullRequestCliError>,
    fallback: A,
  ) => Effect.Effect<A, GitLabPullRequestCliError>;
  readonly projectPath: (repository: string) => string;
  readonly query: (params: ReadonlyArray<readonly [string, string]>) => string;
  readonly readError: (context: {
    readonly cwd: string;
    readonly operation: string;
    readonly cause: unknown;
  }) => GitLabMergeRequestReadError;
}): BetterT3GitLabJobs {
  const { api, orWhenUnanswered, projectPath, query, readError } = gitlab;

  const pipelineJobs = Effect.fn("GitLabPullRequestCli.pipelineJobs")(function* (
    input: {
      readonly cwd: string;
      readonly host?: string | undefined;
      readonly repository: string;
      readonly pipelineId: number;
    },
    kind: "jobs" | "bridges",
  ) {
    const jobs: GitLabPipelineJob[] = [];
    for (let page = 1; page <= MAX_PIPELINE_JOB_PAGES; page += 1) {
      const result = yield* api({
        cwd: input.cwd,
        host: input.host,
        path: `projects/${projectPath(input.repository)}/pipelines/${input.pipelineId}/${kind}?${query(
          [
            ["per_page", String(MAX_PAGE_SIZE)],
            ["page", String(page)],
            ...(kind === "jobs" ? [["include_retried", "false"] as const] : []),
          ],
        )}`,
      });
      if (result.stdoutTruncated || result.stdoutInvalidUtf8) {
        return yield* readError({
          cwd: input.cwd,
          operation: "listPipelineChecks",
          cause: new Error("The pipeline job response was incomplete."),
        });
      }
      const decoded = decodePipelineJobsJson(result.stdout);
      if (Result.isFailure(decoded)) {
        return yield* readError({
          cwd: input.cwd,
          operation: "listPipelineChecks",
          cause: decoded.failure,
        });
      }
      jobs.push(...decoded.success);
      if (decoded.success.length < MAX_PAGE_SIZE) return jobs;
    }
    return yield* readError({
      cwd: input.cwd,
      operation: "listPipelineChecks",
      cause: new Error("The pipeline job list exceeded its pagination limit."),
    });
  });

  return {
    getJobLog: Effect.fn("GitLabPullRequestCli.getJobLog")(function* (input) {
      const path = `projects/${projectPath(input.repository)}/jobs/${input.jobId}`;
      const result = yield* api({ cwd: input.cwd, host: input.host, path });
      const decoded = decodePipelineJobDetailJson(result.stdout);
      if (result.stdoutTruncated || result.stdoutInvalidUtf8 || Result.isFailure(decoded)) {
        return yield* readError({
          cwd: input.cwd,
          operation: "getJobLog",
          cause: new Error("The job metadata was incomplete."),
        });
      }
      const job = decoded.success;
      if (job.id !== input.jobId || job.pipeline.id !== input.pipelineId) {
        return yield* readError({
          cwd: input.cwd,
          operation: "getJobLog",
          cause: new Error("The job does not belong to this merge request's current pipeline."),
        });
      }
      const check = pipelineJobChecks([job], new Set([job.id]))[0]!;
      const complete =
        Boolean(job.erased_at) ||
        ["success", "failed", "canceled", "skipped"].includes(job.status.toLowerCase());
      if (job.erased_at) return { check, text: "", truncated: false, complete };
      const trace = yield* api({
        cwd: input.cwd,
        host: input.host,
        path: `${path}/trace`,
        maxOutputBytes: PULL_REQUEST_CHECK_LOG_MAX_BYTES,
        timeoutMs: 15_000,
        outputMode: "tail",
      }).pipe(
        Effect.catchIf(
          (error) =>
            error._tag === "GitLabCliCommandError" &&
            isVcsProcessExitError(error.cause) &&
            error.cause.failureKind === "not-found",
          () => Effect.succeed(null),
        ),
      );
      return {
        check,
        text: readableGitLabJobTrace(trace?.stdout ?? ""),
        truncated: trace?.stdoutTruncated ?? false,
        complete,
      };
    }),
    pipelineChecks: (input, pipeline, stages) => {
      if (input.pipelineChecks !== true || stages?.some((check) => check.logId !== undefined)) {
        return Effect.succeed(null);
      }
      const stageInput = {
        cwd: input.cwd,
        host: input.host,
        repository: pipeline.projectId === null ? input.repository : String(pipeline.projectId),
        pipelineId: pipeline.id,
      };
      return orWhenUnanswered(
        Effect.all([pipelineJobs(stageInput, "jobs"), pipelineJobs(stageInput, "bridges")], {
          concurrency: 2,
        }).pipe(
          Effect.map(([jobs, bridges]) =>
            pipelineJobChecks([...jobs, ...bridges], new Set(jobs.map((job) => job.id))).map(
              (check): ProviderCheck =>
                check.logId === undefined || pipeline.projectId === null
                  ? check
                  : { ...check, nativeId: `${pipeline.projectId}/${check.logId}` },
            ),
          ),
        ),
        [],
      ).pipe(Effect.map((checks) => (checks.length > 0 ? checks : null)));
    },
  };
}

export function betterT3GitLabCheckLog(
  cli: Pick<GitLabPullRequestCli["Service"], "getJobLog" | "getMergeRequestDetail">,
  mapError: (error: GitLabPullRequestCliError) => PullRequestProviderError,
): NonNullable<PullRequestProviderApi["getCheckLog"]> {
  return Effect.fn("GitLabPullRequestProvider.getCheckLog")(function* (input) {
    const mergeRequest = yield* cli
      .getMergeRequestDetail({ ...input, downstreamChecks: false })
      .pipe(Effect.mapError(mapError));
    const pipeline = mergeRequest.headPipeline;
    if (!pipeline) {
      return yield* new PullRequestProviderError({
        provider: SourceControlProviderKind.make("gitlab"),
        operation: "getCheckLog",
        reason: "failed",
        detail: "This merge request no longer has a pipeline.",
      });
    }
    return yield* cli
      .getJobLog({
        cwd: input.cwd,
        host: input.host,
        repository: pipeline.projectId === null ? input.repository : String(pipeline.projectId),
        pipelineId: pipeline.id,
        jobId: input.checkId,
      })
      .pipe(Effect.mapError(mapError));
  });
}
