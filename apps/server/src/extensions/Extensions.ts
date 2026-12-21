// @effect-diagnostics nodeBuiltinImport:off -- Read Git identity in the exact working directory passed to the Node extension.
import * as NodeChildProcess from "node:child_process";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";
import {
  ExtensionsError,
  type ExtensionsCommand,
  type ExtensionsResult,
  type ExtensionsSnapshot,
  type ProjectId,
  type ThreadId,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";
import { ServerConfig } from "../config.ts";
import { ProjectStoreV2 } from "../orchestration-v2/ProjectStore.ts";
import { ProjectionStoreV2 } from "../orchestration-v2/ProjectionStore.ts";
import { OrchestratorV2 } from "../orchestration-v2/Orchestrator.ts";
import { isRootThread } from "../projectAgent/projectAgentThreads.ts";
import { ServerSettingsService } from "../serverSettings.ts";
import { forkParked } from "../serverActivation.ts";
import { ExtensionHost } from "./Host.ts";
import { ExtensionModelGateway } from "./ModelGateway.ts";

/** Suggested default Git extension catalog for this build. The user can remove it; it does not return. */
const DEFAULT_GIT_EXTENSION_SOURCES = [
  {
    label: "Better T3 Extensions",
    url: "https://github.com/AlexanderDotH/better-t3code-extensions.git",
    directory: "packages",
    autoSync: true,
    paused: false,
  },
];

export class Extensions extends Context.Service<
  Extensions,
  {
    readonly subscribe: (id?: ThreadId) => Stream.Stream<ExtensionsSnapshot, ExtensionsError>;
    readonly command: (
      input: ExtensionsCommand,
      agent?: boolean,
    ) => Effect.Effect<ExtensionsResult, ExtensionsError>;
    readonly tools: (
      id: ThreadId,
    ) => Effect.Effect<Awaited<ReturnType<ExtensionHost["tools"]>>, ExtensionsError>;
    readonly context: (id: ThreadId) => Effect.Effect<string>;
    readonly settled: (id: ThreadId) => Effect.Effect<void>;
  }
>()("t3/extensions/Extensions") {}

const exec = NodeUtil.promisify(NodeChildProcess.execFile);
async function checkout(cwd: string) {
  const git = async (args: string[]) =>
    exec("git", args, { cwd, timeout: 1500, maxBuffer: 16384, windowsHide: true }).then(
      (r) => r.stdout.trim(),
      () => "",
    );
  const [branch, commit] = await Promise.all([
    git(["symbolic-ref", "-q", "--short", "HEAD"]),
    git(["rev-parse", "--verify", "HEAD"]),
  ]);
  return { branch, commit };
}

export const layer = Layer.effect(
  Extensions,
  Effect.gen(function* () {
    const config = yield* ServerConfig;
    const projects = yield* ProjectStoreV2;
    const projections = yield* ProjectionStoreV2;
    const { managedPolicy } = yield* ServerSettingsService;
    const disabled = managedPolicy?.limits?.extensions === false;
    const requireProject = Effect.fn("Extensions.requireProject")(function* (id: ProjectId) {
      const project = Option.getOrUndefined(yield* projects.get(id));
      if (!project) return yield* new ExtensionsError({ message: "Project unavailable." });
      return project;
    });
    const resolveProject = Effect.fn("Extensions.resolveProject")(function* (id: ThreadId) {
      const thread = yield* projections.getThreadShell(id);
      return thread && thread.deletedAt === null && !thread.linkOrigin && isRootThread(thread)
        ? thread.projectId
        : undefined;
    });
    const resolve = Effect.fn("Extensions.resolve")(function* (id: ThreadId) {
      const thread = yield* projections.getThreadShell(id);
      if (!thread || thread.deletedAt !== null || thread.linkOrigin)
        return yield* new ExtensionsError({
          message: "Open a local, saved chat to use extensions.",
        });
      const project = yield* requireProject(thread.projectId);
      const cwd = thread.worktreePath ?? project.workspaceRoot;
      const git = yield* Effect.promise(() => checkout(cwd));
      return {
        projectId: thread.projectId,
        cwd,
        ...git,
        issues: (thread.issues ?? [])
          .filter((issue) => issue.tracker === "jira")
          .map(({ key, title, url }) => ({ key, title, url })),
      };
    });
    const clock = yield* Clock.Clock;
    const gateway = yield* ExtensionModelGateway;
    const run = Effect.runPromiseWith(yield* Effect.context<never>());
    const root = NodePath.join(config.stateDir, "extensions");
    const host = new ExtensionHost(
      root,
      (id) => run(resolve(id)),
      (id) => run(resolveProject(id)),
      () => clock.currentTimeMillisUnsafe(),
      { gateway, dataRoot: NodePath.join(root, "data") },
    );
    yield* Effect.addFinalizer(() => Effect.sync(() => host.close()));
    const call = <T>(fn: () => Promise<T>) =>
      Effect.tryPromise({
        try: () => {
          if (disabled) throw new Error("Extensions are disabled by managed policy.");
          return fn();
        },
        catch: (cause) =>
          new ExtensionsError({
            message: cause instanceof Error ? cause.message : "Extension operation failed.",
          }),
      });
    if (!disabled) {
      // Suggest the default catalog once. The user can remove it; the marker keeps it from returning.
      yield* forkParked(
        call(() => host.seedDefaultGitSources(DEFAULT_GIT_EXTENSION_SOURCES)).pipe(
          Effect.catch(() => Effect.logWarning("Could not seed default extension sources.")),
        ),
      );
      // Each source becomes due one hour after its own refresh, independent of server startup.
      yield* forkParked(
        call(() => host.syncDue()).pipe(
          Effect.catch(() => Effect.logWarning("Could not refresh Git extension catalogs.")),
          Effect.repeat(Schedule.spaced("1 minute")),
        ),
      );
    }
    const command = Effect.fn("Extensions.command")((input: ExtensionsCommand, agent = false) =>
      call(async () => {
        if (input.op === "activate" && input.projectId) await run(requireProject(input.projectId));
        return agent ? host.agentAction(input) : host.command(input);
      }),
    );
    const subscribe = (id?: ThreadId) =>
      disabled
        ? Stream.fail(
            new ExtensionsError({ message: "Extensions are disabled by managed policy." }),
          )
        : Stream.callback<void>(
            (queue) =>
              Effect.gen(function* () {
                const notify = () => {
                  Queue.offerUnsafe(queue, undefined);
                };
                const dispose = host.subscribe(id, notify);
                yield* Effect.addFinalizer(() => Effect.sync(dispose));
                notify();
                return yield* Effect.never;
              }),
            { bufferSize: 1, strategy: "sliding" },
          ).pipe(Stream.mapEffect(() => call(() => host.snapshot(id))));
    const context = Effect.fn("Extensions.context")((id: ThreadId) =>
      call(async () => {
        const value = await host.event(id, "context");
        void host.event(id, "message").catch(() => undefined);
        return value;
      }).pipe(
        Effect.timeout("1500 millis"),
        Effect.orElseSucceed(() => ""),
      ),
    );
    return Extensions.of({
      command,
      subscribe,
      context,
      tools: Effect.fn("Extensions.tools")((id: ThreadId) => call(() => host.tools(id))),
      settled: Effect.fn("Extensions.settled")((id: ThreadId) =>
        call(() => host.event(id, "settled")).pipe(Effect.ignore),
      ),
    });
  }),
);

export const events = Layer.effectDiscard(
  Effect.gen(function* () {
    const engine = yield* OrchestratorV2;
    const extensions = yield* Extensions;
    const seen = new Set<string>();
    yield* forkParked(
      engine.streamDomainEvents.pipe(
        Stream.runForEach((event) => {
          if (
            event.type !== "run.updated" ||
            !event.payload.completedAt ||
            !event.payload.startedAt ||
            seen.has(event.payload.id)
          )
            return Effect.void;
          seen.add(event.payload.id);
          if (seen.size > 1024) seen.delete(seen.values().next().value!);
          return extensions.settled(event.threadId);
        }),
      ),
    );
  }),
);
