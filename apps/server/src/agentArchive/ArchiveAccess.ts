import {
  AgentAppId,
  type AgentAppInvalidError,
  type AgentAppManifest,
  AgentArchiveError,
  type AgentAppPermission,
  type ArchiveSettings,
  type ModelSelection,
  type ProjectId,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Stream from "effect/Stream";

import * as AgentApps from "../agentApps/AgentApps.ts";
import { AgentAppThreads } from "../agentApps/AgentAppThreads.ts";

/** `agent` is the one the user chose for the app; it replaces the model the document names. */
export interface ArchiveAgentSettings extends ArchiveSettings {
  readonly agent?: ModelSelection;
}

/** What the archive needs to know about its app, kept apart from everything else `AgentApps` depends on. */
export class ArchiveAccess extends Context.Service<
  ArchiveAccess,
  {
    /** Fails with code "permission" (naming it) or "not-found". Checked on every command and before every job. */
    readonly require: (
      appId: string,
      permission: AgentAppPermission,
    ) => Effect.Effect<void, AgentArchiveError>;
    /** The project whose provider settings apply; fails with code "invalid" and a fix in the text when none is chosen. */
    readonly projectId: (appId: string) => Effect.Effect<ProjectId, AgentArchiveError>;
    readonly withAgent: (
      appId: string,
      settings: ArchiveSettings,
    ) => Effect.Effect<ArchiveAgentSettings, AgentArchiveError>;
    readonly credential: (
      appId: string,
      name: string,
    ) => Effect.Effect<string | undefined, AgentArchiveError>;
    readonly app: (appId: string) => Effect.Effect<AgentAppManifest, AgentArchiveError>;
    readonly storeFile: (
      appId: string,
      file: {
        readonly name: string;
        readonly mimeType: string;
        readonly body: Stream.Stream<Uint8Array, AgentAppInvalidError>;
      },
    ) => Effect.Effect<void, AgentArchiveError>;
    /** An uploaded app file, and removing it once imported or cancelled. */
    readonly uploadedFile: (
      appId: string,
      name: string,
    ) => Effect.Effect<{ readonly path: string; readonly sizeBytes: number }, AgentArchiveError>;
    readonly removeUploadedFile: (appId: string, name: string) => Effect.Effect<void>;
  }
>()("t3/agentArchive/ArchiveAccess") {}

const appNotFound = () =>
  new AgentArchiveError({ code: "not-found", reason: "This app no longer exists." });

const make = Effect.gen(function* () {
  const apps = yield* AgentApps.AgentApps;
  const threads = yield* AgentAppThreads;

  return ArchiveAccess.of({
    require: Effect.fn("ArchiveAccess.require")(function* (appId, permission) {
      yield* apps
        .archiveAccess(appId, permission)
        .pipe(Effect.catchTags({ AgentAppNotFoundError: () => Effect.fail(appNotFound()) }));
    }),
    projectId: Effect.fn("ArchiveAccess.projectId")(function* (appId) {
      const projectId = yield* apps
        .projectId(appId)
        .pipe(Effect.provideService(AgentAppThreads, threads), Effect.mapError(appNotFound));
      if (Option.isSome(projectId)) return projectId.value;
      return yield* new AgentArchiveError({
        code: "invalid",
        reason: "Choose a project in the app's settings. Its model provider does the analysis.",
      });
    }),
    withAgent: Effect.fn("ArchiveAccess.withAgent")(function* (appId, settings) {
      const { agentModel: agent } = yield* apps.get(appId).pipe(Effect.mapError(appNotFound));
      return agent === undefined ? settings : { ...settings, model: agent.model, agent };
    }),
    credential: Effect.fn("ArchiveAccess.credential")(function* (appId, name) {
      return Option.getOrUndefined(
        yield* apps.credential(appId, name).pipe(Effect.mapError(appNotFound)),
      );
    }),
    app: Effect.fn("ArchiveAccess.app")(function* (appId) {
      return yield* apps.get(appId).pipe(Effect.mapError(appNotFound));
    }),
    storeFile: Effect.fn("ArchiveAccess.storeFile")(function* (appId, file) {
      yield* apps
        .storeFile({ id: appId, ...file })
        .pipe(
          Effect.mapError((error) =>
            error._tag === "AgentAppNotFoundError"
              ? appNotFound()
              : new AgentArchiveError({ code: "invalid", reason: error.message }),
          ),
        );
    }),
    uploadedFile: Effect.fn("ArchiveAccess.uploadedFile")(function* (appId, name) {
      const { file, path } = yield* apps.filePath({ id: AgentAppId.make(appId), name }).pipe(
        Effect.catchTags({
          AgentAppNotFoundError: (error) =>
            Effect.fail(
              error.file === undefined
                ? appNotFound()
                : new AgentArchiveError({
                    code: "not-found",
                    reason: "The uploaded file is no longer there. Upload it again.",
                  }),
            ),
          AgentAppInvalidError: (error) =>
            Effect.fail(new AgentArchiveError({ code: "invalid", reason: error.reason })),
        }),
      );
      return { path, sizeBytes: file.sizeBytes };
    }),
    removeUploadedFile: Effect.fn("ArchiveAccess.removeUploadedFile")(function* (appId, name) {
      yield* apps.deleteFile({ id: AgentAppId.make(appId), name }).pipe(Effect.ignore);
    }),
  });
});

export const layer = Layer.effect(ArchiveAccess, make);
