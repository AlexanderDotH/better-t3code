import {
  AGENT_APP_RESULT_MAX_CHARS,
  AgentAppAgentStartError,
  type AgentAppAgentStatus,
  type AgentAppAgentStatusResult,
  type ModelSelection,
  type OrchestrationV2ThreadShell,
  type ProjectId,
  type ThreadId,
} from "@t3tools/contracts";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { resolveNewThreadModelSelection } from "@t3tools/shared/usageLimits";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";

import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";

/** Resolves the project model and reads results from pre-v3 agent threads. */
export class AgentAppThreads extends Context.Service<
  AgentAppThreads,
  {
    readonly projectExists: (projectId: ProjectId) => Effect.Effect<boolean>;
    readonly threadProjectId: (threadId: ThreadId) => Effect.Effect<ProjectId | undefined>;
    readonly prepare: (input: {
      readonly projectId: ProjectId;
      readonly prompt: string;
      /** The agent the user chose for the app. */
      readonly modelSelection?: ModelSelection | undefined;
    }) => Effect.Effect<Effect.Effect<string, AgentAppAgentStartError>, AgentAppAgentStartError>;
    readonly status: (threadId: ThreadId) => Effect.Effect<AgentAppAgentStatusResult>;
  }
>()("t3/agentApps/AgentAppThreads") {}

const statusOf = (shell: OrchestrationV2ThreadShell): AgentAppAgentStatus => {
  if (shell.pendingRuntimeRequest !== null) return "waiting";
  switch (shell.status) {
    case "preparing":
    case "queued":
    case "starting":
    case "running":
      return "running";
    case "waiting":
      return "waiting";
    case "completed":
    case "idle":
      return "completed";
    default:
      return "failed";
  }
};

const launchFailed = (reason: string) =>
  new AgentAppAgentStartError({ code: "launch-failed", reason });

/** Built from the services a connection already holds, so it reaches the same orchestration. */
export const makeAgentAppThreads = Effect.gen(function* () {
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const projects = yield* ProjectService.ProjectService;
  const settingsService = yield* ServerSettings.ServerSettingsService;
  const providers = yield* ProviderRegistry.ProviderRegistry;
  const generation = yield* TextGeneration.TextGeneration;
  const fs = yield* FileSystem.FileSystem;

  const readShell = (threadId: ThreadId) =>
    threads.getThreadShell(threadId).pipe(
      Effect.orElseSucceed(() => null),
      Effect.map((shell) => (shell === null || shell.deletedAt !== null ? null : shell)),
    );

  return AgentAppThreads.of({
    projectExists: Effect.fn("AgentAppThreads.projectExists")(function* (projectId: ProjectId) {
      return yield* projects.getById(projectId).pipe(
        Effect.map(Option.isSome),
        Effect.orElseSucceed(() => false),
      );
    }),
    threadProjectId: Effect.fn("AgentAppThreads.threadProjectId")(function* (threadId: ThreadId) {
      return (yield* readShell(threadId))?.projectId;
    }),
    prepare: Effect.fn("AgentAppThreads.prepare")(function* (input) {
      const project = yield* projects.getById(input.projectId).pipe(
        Effect.orElseSucceed(() => Option.none()),
        Effect.map(Option.getOrUndefined),
      );
      if (project === undefined) {
        return yield* new AgentAppAgentStartError({
          code: "project-required",
          reason: "The app's project no longer exists. Choose a project for its agents.",
        });
      }
      const settings = yield* settingsService.getSettings.pipe(
        Effect.mapError(() => launchFailed("Could not read the settings.")),
      );
      // The defaults the composer starts a new thread with in this project.
      const projectSettings = resolveProjectSettings(settings, input.projectId, project).settings;
      const available = yield* providers.getProviders;
      const modelSelection =
        input.modelSelection ??
        resolveNewThreadModelSelection({
          defaultSelection: projectSettings.defaultModelSelection,
          fallbackSelection: projectSettings.fallbackModelSelection,
          // A fallback that cannot run app jobs would fail where waiting for the limit would not.
          providers: available.filter((provider) => provider.supportsAgentApps === true),
          settings: projectSettings,
          projectId: input.projectId,
          now: DateTime.toEpochMillis(yield* DateTime.now),
        }).selection;
      if (modelSelection === null) {
        return yield* launchFailed("The project has no default model. Choose one in Settings.");
      }
      const provider = available.find(
        (candidate) => candidate.instanceId === modelSelection.instanceId,
      );
      if (provider?.supportsAgentApps !== true) {
        return yield* launchFailed(
          "This model cannot run app jobs. Choose another one as this app's agent.",
        );
      }
      const run = generation.runAgentApp;
      if (!run) return yield* launchFailed("This server cannot run background app jobs.");
      // Never inherit a chat's workspace or runtime mode.
      return fs.makeTempDirectoryScoped({ prefix: "t3-app-job-" }).pipe(
        Effect.flatMap((cwd) =>
          run({ cwd, projectId: input.projectId, modelSelection, prompt: input.prompt }),
        ),
        Effect.scoped,
        Effect.mapError(() =>
          launchFailed("The app job failed. Check its agent and usage limits, or choose another."),
        ),
      );
    }),
    status: Effect.fn("AgentAppThreads.status")(function* (threadId) {
      const shell = yield* readShell(threadId);
      if (shell === null) {
        return {
          status: "unknown",
          title: "",
          updatedAt: DateTime.formatIso(yield* DateTime.now),
        } satisfies AgentAppAgentStatusResult;
      }
      const status = statusOf(shell);
      const updatedAt = DateTime.formatIso(shell.updatedAt);
      if (status !== "completed") return { status, title: shell.title, updatedAt };
      const answer = yield* threads
        .getThreadRecords(threadId, ["messages"], {
          messageRoles: ["assistant"],
          recentMessageLimit: 1,
        })
        .pipe(
          Effect.map((records) => records.messages.at(-1)?.text),
          Effect.orElseSucceed(() => undefined),
        );
      if (!answer || answer.length > AGENT_APP_RESULT_MAX_CHARS) {
        return {
          status: "failed" as const,
          title: shell.title,
          updatedAt,
          error: "The saved answer is missing or too large.",
        };
      }
      return { status, title: shell.title, updatedAt, lastAssistantText: answer };
    }),
  });
});
