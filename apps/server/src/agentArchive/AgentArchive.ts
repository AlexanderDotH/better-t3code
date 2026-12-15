import {
  AGENT_ARCHIVE_TRANSCRIPTION_CREDENTIAL,
  AgentArchiveError,
  type AgentAppArchiveCommandInput,
  type AgentAppArchiveQueryInput,
  type AgentAppSummary,
  type ArchiveCommandResult,
  type ArchiveJobKind,
  ArchiveMediaKind,
  type ArchiveQueryResult,
  ModelSelection,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import * as AgentApps from "../agentApps/AgentApps.ts";
import * as AgentAppThreads from "../agentApps/AgentAppThreads.ts";
import * as AssetSigner from "../assets/AssetSigner.ts";
import { base64UrlDecodeUtf8, base64UrlEncode } from "../auth/utils.ts";
import * as ProcessRunner from "../processRunner.ts";
import { forkParked } from "../serverActivation.ts";
import * as ArchiveAccess from "./ArchiveAccess.ts";
import * as ArchiveDatabase from "./ArchiveDatabase.ts";
import * as ArchiveExports from "./ArchiveExports.ts";
import * as ArchiveImports from "./ArchiveImports.ts";
import * as ArchiveInsights from "./ArchiveInsights.ts";
import { makeInsightJobHandlers } from "./ArchiveInsights.ts";
import * as ArchiveJobs from "./ArchiveJobs.ts";
import { makeMediaJobHandlers } from "./ArchiveMediaJobs.ts";
import { makeThumbnail } from "./ArchiveMediaTools.ts";
import * as ArchiveModel from "./ArchiveModel.ts";
import * as ArchiveReads from "./ArchiveReads.ts";
import { makeTranscription } from "./ArchiveTranscription.ts";
import { forgetJob, providerCopies, takeCancelledCopies } from "./providerCopies.ts";

export const AGENT_ARCHIVE_MEDIA_ROUTE_PREFIX = "/api/agent-apps/media";
const MEDIA_URL_TTL_MS = 10 * 60_000;

const MediaVariant = Schema.Literals(["original", "thumbnail"]);

const MediaClaims = Schema.Struct({
  v: Schema.Literal(1),
  // The signing key is shared with other URLs; this keeps their tokens apart.
  kind: Schema.Literal("agent-archive-media"),
  id: Schema.String,
  mediaId: Schema.String,
  variant: MediaVariant,
  expiresAt: Schema.Number,
});
type MediaClaims = typeof MediaClaims.Type;
const mediaClaimsJson = Schema.fromJsonString(MediaClaims);
const encodeMediaClaims = Schema.encodeSync(mediaClaimsJson);
const decodeMediaClaims = Schema.decodeUnknownOption(mediaClaimsJson);

const MediaRow = Schema.Struct({
  name: Schema.String,
  kind: ArchiveMediaKind,
  mimeType: Schema.String,
});
const decodeMediaRow = Schema.decodeUnknownOption(MediaRow);

const decodeClaims = (encoded: string): MediaClaims | undefined => {
  try {
    return Option.getOrUndefined(decodeMediaClaims(base64UrlDecodeUtf8(encoded)));
  } catch {
    return undefined;
  }
};

interface ArchiveMediaFile {
  readonly path: string;
  readonly name: string;
  readonly mimeType: string;
}

/** Every way into an app's archive. Checks the app's permissions, then hands over to the service that owns the work. */
export class AgentArchive extends Context.Service<
  AgentArchive,
  {
    readonly query: (
      input: AgentAppArchiveQueryInput,
    ) => Effect.Effect<ArchiveQueryResult, AgentArchiveError>;
    readonly command: (
      input: AgentAppArchiveCommandInput,
    ) => Effect.Effect<ArchiveCommandResult, AgentArchiveError>;
    /** The file a signed `media-url` points at, while the URL is valid and the app may keep its archive. */
    readonly openMedia: (token: string) => Effect.Effect<ArchiveMediaFile, AgentArchiveError>;
    /** Before the app or its data is deleted: stops the work and has AssemblyAI delete what it still holds. */
    readonly prepareRemoval: (id: string) => Effect.Effect<void>;
  }
>()("t3/agentArchive/AgentArchive") {}

/** Waits between 30 seconds and an hour, for about a day. */
const FORGET_SCHEDULE = Schedule.min([
  Schedule.exponential("30 seconds"),
  Schedule.spaced("1 hour"),
]).pipe(Schedule.upTo({ times: 30 }));

const JOB_PERMISSIONS = ["media", "transcription", "background"] as const;
type JobPermission = (typeof JOB_PERMISSIONS)[number];

const MEDIA_KINDS = ["image", "video", "document", "other", "issue"] as const;
/** The jobs that stop when a permission is taken away. */
const JOB_KINDS_BY_PERMISSION: Readonly<Record<JobPermission, ReadonlyArray<ArchiveJobKind>>> = {
  media: MEDIA_KINDS,
  transcription: ["audio"],
  background: [...MEDIA_KINDS, "audio", "plan", "section", "period", "report", "chat"],
};

const mediaNotFound = () =>
  new AgentArchiveError({ code: "not-found", reason: "This file is not in the app's archive." });

export const make = Effect.gen(function* () {
  const apps = yield* AgentApps.AgentApps;
  const access = yield* ArchiveAccess.ArchiveAccess;
  const database = yield* ArchiveDatabase.ArchiveDatabase;
  const imports = yield* ArchiveImports.ArchiveImports;
  const exports = yield* ArchiveExports.ArchiveExports;
  const reads = yield* ArchiveReads.ArchiveReads;
  const insights = yield* ArchiveInsights.ArchiveInsights;
  const jobs = yield* ArchiveJobs.ArchiveJobs;
  const signer = yield* AssetSigner.AssetSigner;
  const toolServices = yield* Effect.context<
    FileSystem.FileSystem | Path.Path | ProcessRunner.ProcessRunner
  >();
  // A page of media asks for all its thumbnails at once; each new one starts a process.
  const thumbnails = yield* Semaphore.make(6);
  const recovered = yield* Deferred.make<void>();
  const transcription = yield* makeTranscription;
  const scope = yield* Effect.scope;

  const forgetCancelled = Effect.fn("AgentArchive.forgetCancelled")(function* (id: string) {
    const copies = yield* database.transaction(id, takeCancelledCopies);
    yield* jobs.enqueue(id, copies.map(forgetJob));
  });

  const readMedium = Effect.fn("AgentArchive.readMedium")(function* (id: string, mediaId: string) {
    if (!(yield* database.exists(id))) return yield* mediaNotFound();
    const row = yield* database.use(id, (sqlite) =>
      sqlite
        .prepare("SELECT name, kind, mime_type AS mimeType FROM media WHERE id = ?")
        .get(mediaId),
    );
    const medium = decodeMediaRow(row);
    if (Option.isNone(medium)) return yield* mediaNotFound();
    return medium.value;
  });

  const mediaUrl = Effect.fn("AgentArchive.mediaUrl")(function* (
    id: string,
    query: { readonly mediaId: string; readonly variant?: typeof MediaVariant.Type },
  ) {
    const medium = yield* readMedium(id, query.mediaId);
    const expiresAt = (yield* Clock.currentTimeMillis) + MEDIA_URL_TTL_MS;
    const payload = base64UrlEncode(
      encodeMediaClaims({
        v: 1,
        kind: "agent-archive-media",
        id,
        mediaId: query.mediaId,
        variant: query.variant ?? "original",
        expiresAt,
      }),
    );
    const signature = yield* signer.sign(payload).pipe(Effect.orDie);
    return {
      relativeUrl: `${AGENT_ARCHIVE_MEDIA_ROUTE_PREFIX}/${payload}.${signature}`,
      mimeType: medium.mimeType,
      kind: medium.kind,
      expiresAt,
    };
  });

  const query: AgentArchive["Service"]["query"] = Effect.fn("AgentArchive.query")(function* ({
    id,
    query,
  }) {
    yield* Effect.annotateCurrentSpan({ "agent_archive.view": query.view });
    yield* access.require(id, "archive");
    switch (query.view) {
      case "imports":
        return { view: query.view, ...(yield* imports.list(id)), export: exports.current(id) };
      case "overview":
        return { view: query.view, ...(yield* insights.overview(id, query.snapshotId)) };
      case "messages":
        return { view: query.view, ...(yield* reads.messages(id, query)) };
      case "media":
        return { view: query.view, ...(yield* reads.media(id, query)) };
      case "media-item":
        return { view: query.view, media: yield* reads.mediaItem(id, query) };
      case "media-url":
        return { view: query.view, ...(yield* mediaUrl(id, query)) };
      case "queue":
        return { view: query.view, queue: yield* jobs.progress(id) };
      case "reports":
        return { view: query.view, reports: yield* insights.reports(id, query.snapshotId) };
      case "chats":
        return { view: query.view, chats: yield* insights.chats(id) };
      case "chat":
        return { view: query.view, ...(yield* insights.chat(id, query.chatId)) };
      case "compare":
        return { view: query.view, ...(yield* imports.compare(id, query)) };
      case "issues":
        return { view: query.view, ...(yield* reads.issues(id, query)) };
    }
  });

  const command: AgentArchive["Service"]["command"] = Effect.fn("AgentArchive.command")(function* ({
    id,
    command,
  }): Effect.fn.Return<ArchiveCommandResult, AgentArchiveError> {
    yield* Effect.annotateCurrentSpan({ "agent_archive.action": command.action });
    yield* access.require(id, "archive");
    switch (command.action) {
      case "preview":
        return yield* imports.preview(id, command);
      case "detect-format":
        // The permission "archive" alone promises that nothing is sent.
        yield* access.require(id, "background");
        yield* imports.detectFormat(id, command);
        return { importId: command.importId };
      case "assign":
        yield* imports.assign(id, command);
        return { importId: command.importId };
      case "confirm":
        yield* access.require(id, "background");
        return yield* imports.confirm(id, command);
      case "cancel":
        yield* imports.cancel(id, command.importId);
        return { importId: command.importId };
      case "delete-snapshot":
        yield* imports.deleteSnapshot(id, command.snapshotId);
        return { snapshotId: command.snapshotId };
      case "export":
        yield* exports.start(id, { chats: command.chats ?? false });
        return {};
      case "cancel-export":
        yield* exports.cancel(id);
        return {};
      case "queue":
        // Stopping work is never refused.
        if (command.control === "resume" || command.control === "retry") {
          yield* access.require(id, "background");
        }
        yield* jobs.control(id, command);
        if (command.control === "cancel" && (yield* database.exists(id))) {
          yield* forgetCancelled(id);
        }
        return {};
      case "rewrite-reports":
        yield* access.require(id, "background");
        yield* insights.rewriteReports(id, command);
        return {};
      case "ask":
        yield* access.require(id, "background");
        return yield* insights.ask(id, command);
      case "stop-answer":
        yield* insights.stopAnswer(id, command.chatId);
        return { chatId: command.chatId };
      case "rename-chat":
        yield* insights.renameChat(id, command);
        return { chatId: command.chatId };
      case "delete-chat":
        yield* insights.deleteChat(id, command.chatId);
        return { chatId: command.chatId };
    }
  });

  const openMedia: AgentArchive["Service"]["openMedia"] = Effect.fn("AgentArchive.openMedia")(
    function* (token) {
      const [payload, signature, extra] = token.split(".");
      const signed =
        payload !== undefined &&
        signature !== undefined &&
        extra === undefined &&
        (yield* signer.verify(payload, signature).pipe(Effect.orElseSucceed(() => false)));
      const claims = signed ? decodeClaims(payload) : undefined;
      if (claims === undefined || claims.expiresAt <= (yield* Clock.currentTimeMillis)) {
        return yield* mediaNotFound();
      }
      yield* access.require(claims.id, "archive");
      const medium = yield* readMedium(claims.id, claims.mediaId);
      const paths = database.paths(claims.id);
      const original = {
        path: ArchiveDatabase.archiveMediaFile(paths, claims.mediaId),
        name: medium.name,
        mimeType: medium.mimeType,
      };
      const { kind } = medium;
      if (
        claims.variant === "original" ||
        (kind !== "image" && kind !== "sticker" && kind !== "video")
      ) {
        return original;
      }
      return yield* makeThumbnail({ paths, mediaId: claims.mediaId, kind }).pipe(
        Effect.map((thumbnail) => ({ ...original, ...thumbnail })),
        Effect.orElseSucceed(() => original),
        thumbnails.withPermit,
        Effect.provide(toolServices),
      );
    },
  );

  const stopJobs = Effect.fn("AgentArchive.stopJobs")(function* (
    id: string,
    revoked: ReadonlyArray<JobPermission>,
  ) {
    if (!(yield* database.exists(id))) return;
    const kinds = new Set(revoked.flatMap((permission) => JOB_KINDS_BY_PERMISSION[permission]));
    for (const kind of kinds) yield* jobs.control(id, { control: "cancel", kind });
    yield* forgetCancelled(id);
    // Queued again, each job meets the permission check and is shown as blocked with what to do.
    for (const kind of kinds) {
      if (kind !== "chat") yield* jobs.control(id, { control: "retry", kind });
    }
  });

  const prepareRemoval: AgentArchive["Service"]["prepareRemoval"] = Effect.fn(
    "AgentArchive.prepareRemoval",
  )(
    function* (id) {
      if (!(yield* database.exists(id))) return;
      yield* database.close(id);
      const copies = yield* database.use(id, providerCopies);
      const apiKey = yield* access.credential(id, AGENT_ARCHIVE_TRANSCRIPTION_CREDENTIAL);
      if (copies.length === 0 || apiKey === undefined) return;
      // The archive is gone by then, so this outlives it and cannot be shown in the app.
      yield* Effect.forEach(
        copies,
        (transcriptId) =>
          transcription.remove(apiKey, transcriptId).pipe(Effect.retry(FORGET_SCHEDULE)),
        { discard: true },
      ).pipe(
        Effect.catch(() =>
          Effect.logWarning("AssemblyAI did not confirm deleting the last recordings of an app", {
            appId: id,
            count: copies.length,
          }),
        ),
        Effect.forkIn(scope),
      );
    },
    // Whatever goes wrong here, the user's own data still has to be deletable.
    Effect.catch((error) =>
      Effect.logWarning("The recordings an app sent could not be looked up before its removal", {
        code: error.code,
      }),
    ),
  );

  const isSameAgent = Schema.toEquivalence(Schema.UndefinedOr(ModelSelection));
  let known: ReadonlyMap<string, AgentAppSummary> = new Map();
  const followApps = Effect.fn("AgentArchive.followApps")(function* (
    list: ReadonlyArray<AgentAppSummary>,
  ) {
    const earlier = known;
    known = new Map(list.map((app) => [app.id, app]));
    for (const { id, permissions, agentModel } of list) {
      const app = earlier.get(id);
      const before = app?.permissions;
      // Without "archive", `AgentApps.save` has closed the archive, and with it all work.
      if (before === undefined || !permissions.includes("archive")) continue;
      if (!before.includes("archive")) {
        yield* jobs.recover;
        continue;
      }
      if (!isSameAgent(app?.agentModel, agentModel)) {
        yield* jobs.agentChanged(id).pipe(
          Effect.catch((error) =>
            Effect.logWarning("Archive work could not go over to another agent", {
              appId: id,
              code: error.code,
            }),
          ),
        );
      }
      const revoked = JOB_PERMISSIONS.filter(
        (permission) => before.includes(permission) && !permissions.includes(permission),
      );
      if (revoked.length === 0) continue;
      yield* stopJobs(id, revoked).pipe(
        Effect.catch((error) =>
          Effect.logWarning("Archive work could not be stopped after a permission was removed", {
            appId: id,
            code: error.code,
          }),
        ),
      );
    }
  });

  yield* forkParked(
    imports.recover.pipe(
      Effect.andThen(jobs.recover),
      Effect.ensuring(Deferred.succeed(recovered, undefined)),
    ),
  );
  yield* forkParked(apps.changes.pipe(Stream.runForEach(followApps)));

  return AgentArchive.of({ query, command, openMedia, prepareRemoval });
});

const layerJobHandlers = Layer.effect(
  ArchiveJobs.ArchiveJobHandlers,
  Effect.gen(function* () {
    return { ...(yield* makeMediaJobHandlers), ...(yield* makeInsightJobHandlers) };
  }),
);

const layerThreads = Layer.effect(
  AgentAppThreads.AgentAppThreads,
  AgentAppThreads.makeAgentAppThreads,
);

export const layer = Layer.effect(AgentArchive, make).pipe(
  Layer.provide(Layer.mergeAll(ArchiveImports.layer, ArchiveExports.layer, ArchiveInsights.layer)),
  Layer.provide(ArchiveJobs.layer),
  Layer.provide(layerJobHandlers),
  Layer.provide(ArchiveModel.layer),
  Layer.provide(ArchiveReads.layer),
  Layer.provide(ArchiveAccess.layer),
  Layer.provide(layerThreads),
);
