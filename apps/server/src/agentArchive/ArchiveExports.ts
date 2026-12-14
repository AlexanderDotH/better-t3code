import {
  AGENT_APP_LARGE_FILE_MAX_BYTES,
  AgentAppInvalidError,
  AgentArchiveError,
  type ArchiveExport,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import { exportFileName, exportTime } from "../agentApps/agentAppExport.ts";
import * as ArchiveAccess from "./ArchiveAccess.ts";
import { backupEntries, openBackupReader } from "./archiveBackup.ts";
import * as ArchiveDatabase from "./ArchiveDatabase.ts";
import { archiveFaultForLog } from "./ArchiveDatabase.ts";
import { writeZip, ZIP_MAX_ENTRIES } from "./zipWriter.ts";

/** Writes an app's whole archive into one ZIP file among the app's files. */
export class ArchiveExports extends Context.Service<
  ArchiveExports,
  {
    /** The one running, else how the latest since the server's start ended. */
    readonly current: (appId: string) => ArchiveExport | null;
    readonly start: (
      appId: string,
      options: { readonly chats: boolean },
    ) => Effect.Effect<void, AgentArchiveError>;
    readonly cancel: (appId: string) => Effect.Effect<void>;
  }
>()("t3/agentArchive/ArchiveExports") {}

const STOPPED = "The export was stopped before it finished.";
const isArchiveError = Schema.is(AgentArchiveError);

interface Running {
  state: ArchiveExport;
  fiber?: Fiber.Fiber<unknown>;
}

export const makeArchiveExports = Effect.gen(function* () {
  const access = yield* ArchiveAccess.ArchiveAccess;
  const database = yield* ArchiveDatabase.ArchiveDatabase;
  const exports = new Map<string, Running>();

  const write = Effect.fn("ArchiveExports.write")(function* (
    appId: string,
    options: { readonly chats: boolean; readonly fileName: string; readonly at: DateTime.DateTime },
    onProgress: (percent: number) => void,
  ) {
    const reader = yield* openBackupReader(database.paths(appId));
    const app = yield* access.app(appId);
    const { entries, count, bytes } = yield* Effect.try({
      try: () =>
        backupEntries({
          database: reader,
          paths: database.paths(appId),
          app,
          chats: options.chats,
          createdAt: DateTime.formatIso(options.at),
        }),
      catch: (cause) =>
        isArchiveError(cause)
          ? cause
          : new AgentArchiveError({
              code: "failed",
              reason: "The archive could not be read. Try again.",
            }),
    });
    if (bytes > AGENT_APP_LARGE_FILE_MAX_BYTES || count > ZIP_MAX_ENTRIES) {
      return yield* new AgentArchiveError({
        code: "invalid",
        reason: `The archive is too large to export. One file can hold at most ${AGENT_APP_LARGE_FILE_MAX_BYTES / 1024 ** 3} GB and ${ZIP_MAX_ENTRIES.toLocaleString("en-US")} files.`,
      });
    }
    let written = 0;
    yield* access.storeFile(appId, {
      name: options.fileName,
      mimeType: "application/zip",
      body: Stream.fromAsyncIterable(
        writeZip(entries, DateTime.toDate(options.at)),
        archiveFaultForLog,
      ).pipe(
        Stream.tapError((fault) =>
          Effect.logError("An agent app archive could not be written", { appId, ...fault }),
        ),
        Stream.mapError(
          () => new AgentAppInvalidError({ reason: "The archive could not be read. Try again." }),
        ),
        Stream.tap((chunk) =>
          Effect.sync(() => {
            written += chunk.length;
            onProgress(Math.min(99, Math.floor((written / bytes) * 100)));
          }),
        ),
      ),
    });
  }, Effect.scoped);

  const service = ArchiveExports.of({
    current: (appId) => exports.get(appId)?.state ?? null,
    start: Effect.fn("ArchiveExports.start")(function* (appId, { chats }) {
      const ready =
        (yield* database.exists(appId)) &&
        (yield* database.use(appId, (sqlite) =>
          ArchiveDatabase.resolveSnapshot(sqlite, undefined),
        ));
      if (!ready) {
        return yield* new AgentArchiveError({
          code: "not-found",
          reason: "There is nothing to export yet. Import a chat first.",
        });
      }
      const at = yield* exportTime;
      const fileName = exportFileName((yield* access.app(appId)).name, at);
      const scope = yield* database.scope(appId);
      if (exports.get(appId)?.state.status === "running") {
        return yield* new AgentArchiveError({
          code: "busy",
          reason: "An export is already running. Wait until it is done, or cancel it.",
        });
      }
      const entry: Running = { state: { status: "running", percent: 0, fileName, error: null } };
      exports.set(appId, entry);
      const update = (state: Partial<ArchiveExport>) => {
        entry.state = { ...entry.state, ...state };
      };
      entry.fiber = yield* write(appId, { chats, fileName, at }, (percent) =>
        update({ percent }),
      ).pipe(
        Effect.interruptible,
        Effect.onExit((exit) => {
          if (Exit.isSuccess(exit)) {
            return Effect.sync(() => update({ status: "completed", percent: 100 }));
          }
          const failure = exit.cause.reasons.find(Cause.isFailReason);
          if (failure !== undefined || Cause.hasInterrupts(exit.cause)) {
            return Effect.sync(() =>
              update({ status: "failed", error: failure?.error.reason ?? STOPPED }),
            );
          }
          update({ status: "failed", error: "The export failed for an unexpected reason." });
          return Effect.logError("An agent app archive export failed", {
            appId,
            ...archiveFaultForLog(Cause.squash(exit.cause)),
          });
        }),
        Effect.exit,
        Effect.forkIn(scope),
      );
    }, Effect.uninterruptible),
    cancel: Effect.fn("ArchiveExports.cancel")(function* (appId) {
      const known = exports.get(appId);
      if (known?.fiber !== undefined) yield* Fiber.interrupt(known.fiber);
      // Also how a finished or failed one is cleared from view.
      exports.delete(appId);
    }, Effect.uninterruptible),
  });
  return {
    ...service,
    /** Test hook: resolves when the app's latest export has ended. */
    settled: (appId: string) =>
      Effect.suspend(() => {
        const fiber = exports.get(appId)?.fiber;
        return fiber === undefined ? Effect.void : Effect.asVoid(Fiber.await(fiber));
      }),
  };
});

export const layer = Layer.effect(ArchiveExports, makeArchiveExports);
