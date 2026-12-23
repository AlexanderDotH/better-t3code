import type { VcsError } from "@t3tools/contracts";
import type {
  SourceControlHost,
  SourceControlProcessInput,
} from "@t3tools/source-control-core/server/SourceControlHost";
import * as Cache from "effect/Cache";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";

const SIGN_IN_CHECK_TTL = Duration.minutes(1);

/**
 * GitLab answers a request without a valid login like one for a missing project. After such an
 * answer the returned operator asks glab about the host's login and reports a failed one instead.
 */
export const makeBetterT3SignInFailure = Effect.fnUntraced(function* (options: {
  readonly process: SourceControlHost["Service"]["process"];
  readonly probeEnv: (host: string) => Record<string, string>;
  readonly classifyFailure: NonNullable<SourceControlProcessInput["classifyFailure"]>;
  readonly timeoutMs: number;
}) {
  const signInFailures = yield* Cache.make({
    capacity: 64,
    timeToLive: SIGN_IN_CHECK_TTL,
    lookup: (key: string) => {
      const [cwd, host] = JSON.parse(key) as [string, string];
      return options.process
        .run({
          operation: "GitLabCli.execute",
          command: "glab",
          args: ["auth", "status", "--hostname", host],
          cwd,
          env: options.probeEnv(host),
          classifyFailure: options.classifyFailure,
          timeoutMs: options.timeoutMs,
        })
        .pipe(
          Effect.as(null),
          Effect.catch((error) =>
            Effect.succeed(
              error._tag === "VcsProcessExitError" && error.failureKind === "authentication"
                ? error
                : null,
            ),
          ),
        );
    },
  });

  return (cwd: string, host: string | undefined) =>
    <A>(run: Effect.Effect<A, VcsError>): Effect.Effect<A, VcsError> =>
      run.pipe(
        Effect.catchTags({
          VcsProcessExitError: (error) =>
            error.failureKind !== "not-found" || host === undefined
              ? Effect.fail(error)
              : Cache.get(signInFailures, JSON.stringify([cwd, host])).pipe(
                  Effect.flatMap((signInFailure) => Effect.fail(signInFailure ?? error)),
                ),
        }),
      );
});
