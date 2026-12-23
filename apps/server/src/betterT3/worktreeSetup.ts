import type { ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import type * as ProjectSetupScriptRunner from "../project/ProjectSetupScriptRunner.ts";

/** Runs the project's setup script in a worktree created for a thread; the worktree stays when it fails. */
export const runSetupScript = (
  runner: ProjectSetupScriptRunner.ProjectSetupScriptRunner["Service"],
  input: { readonly threadId?: ThreadId | undefined; readonly cwd: string },
  worktreePath: string,
) => {
  const { threadId } = input;
  if (!threadId) return Effect.void;
  return runner.runForThread({ threadId, projectCwd: input.cwd, worktreePath }).pipe(
    Effect.catch((cause) =>
      Effect.logWarning("GitManager worktree setup script failed", {
        threadId,
        worktreePath,
        cause,
      }),
    ),
    Effect.asVoid,
  );
};
