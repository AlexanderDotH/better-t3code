import type * as NodeSqlite from "node:sqlite";

import {
  AGENT_ARCHIVE_TRANSCRIPTION_CREDENTIAL,
  type AgentArchiveError,
  ArchiveMediaAnalysis,
  ArchiveMediaKind,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import * as ProcessRunner from "../processRunner.ts";
import * as ArchiveAccess from "./ArchiveAccess.ts";
import {
  ArchiveDatabase,
  archiveMediaFile,
  indexSearch,
  prepared,
  resolveSnapshot,
} from "./ArchiveDatabase.ts";
import {
  type ArchiveJobContext,
  ArchiveJobFailure,
  type ArchiveJobHandler,
  type ArchiveJobRequest,
  MODEL_CALLS_PER_APP,
  PICTURES_PER_CALL,
} from "./ArchiveJobs.ts";
import * as Prompts from "./archiveMediaPrompts.ts";
import * as Tools from "./ArchiveMediaTools.ts";
import * as ArchiveModel from "./ArchiveModel.ts";
import { planJob } from "./archiveSections.ts";
import { makePictureSorter, twinsOf } from "./pictureTwins.ts";
import { isForgetJob } from "./providerCopies.ts";
import { makeSharedCalls } from "./sharedCalls.ts";
import { makeTranscription } from "./ArchiveTranscription.ts";

const MESSAGES_AROUND = 6;
const REFERENCES_SHOWN = 3;
const MESSAGE_MAX_CHARS = 600;
const FRAMES_PER_CALL = 10;
/** Pictures start together; this only bridges the time their conversion takes. */
const GATHER_PICTURES_MS = 1_000;
const PICTURES_CONVERTED_AT_ONCE = 4;
const WAIT_FOR_TRANSCRIPT_MS = 20_000;
const WAIT_FOR_MEDIA_MS = 30_000;
const DOCUMENT_PROMPT_MAX_CHARS = 120_000;
const STRINGS_PROMPT_MAX_CHARS = 8_000;
const TRANSCRIPT_PROMPT_MAX_CHARS = 60_000;
const MAX_CARD_BYTES = 20 * 1024 * 1024;
const MAX_SCANNED_PAGES = 10;
const MIN_PAGE_TEXT_CHARS = 16;
const ISSUES_PER_CALL = 25;
const ISSUE_MAX_CHARS = 2_000;

const JOB_OF_KIND: Readonly<Record<ArchiveMediaKind, ArchiveJobRequest["kind"]>> = {
  image: "image",
  sticker: "image",
  video: "video",
  audio: "audio",
  document: "document",
  contact: "document",
  other: "other",
};

/**
 * Every medium of the snapshot without a result, in chat order, plus the snapshot's open issues. A
 * video's own job finds out whether it has sound, so its sound track is planned only once known.
 */
export const planMediaJobs = (
  database: NodeSqlite.DatabaseSync,
  snapshotId: string,
): ReadonlyArray<ArchiveJobRequest> => {
  const media = prepared(
    database,
    `WITH used (media_id, position) AS (
       SELECT m.media_id, MIN(s.position)
         FROM snapshot_messages s JOIN messages m ON m.id = s.message_id
        WHERE s.snapshot_id = ?1 AND m.media_id IS NOT NULL
        GROUP BY m.media_id
       UNION ALL
       SELECT files.value, 9e15
         FROM issues i, json_each(i.context, '$.mediaIds') files
        WHERE i.snapshot_id = ?1 AND i.kind = 'unreferenced-file' AND i.context IS NOT NULL
     )
     SELECT media.id, media.kind,
            EXISTS (SELECT 1 FROM media_analysis a WHERE a.media_id = media.id) AS analysed,
            EXISTS (SELECT 1 FROM transcripts t
                     WHERE t.media_id = media.id
                       AND (t.provider_deleted = 1 OR t.provider_ref IS NULL)) AS transcribed,
            EXISTS (SELECT 1 FROM jobs j WHERE j.key = 'audio:' || media.id) AS has_sound
       FROM used JOIN media ON media.id = used.media_id
      GROUP BY media.id
      ORDER BY MIN(used.position), media.id`,
  ).all(snapshotId);
  const jobs: ArchiveJobRequest[] = [];
  for (const row of media) {
    const ref = row.id as string;
    const kind = JOB_OF_KIND[row.kind as ArchiveMediaKind];
    const plan = (job: ArchiveJobRequest["kind"]) =>
      jobs.push({ kind: job, key: `${job}:${ref}`, ref, snapshotId });
    if (kind !== "audio" && row.analysed === 0) plan(kind);
    if ((kind === "audio" || row.has_sound === 1) && row.transcribed === 0) plan("audio");
  }
  const open = prepared(
    database,
    "SELECT 1 FROM issues WHERE snapshot_id = ? AND state = 'open' LIMIT 1",
  ).get(snapshotId);
  if (open !== undefined) {
    jobs.push({ kind: "issue", key: `issue:${snapshotId}`, ref: snapshotId, snapshotId });
  }
  return jobs;
};

const storageFailure = (error: AgentArchiveError) =>
  new ArchiveJobFailure({
    outcome: error.code === "permission" ? "blocked" : "retry",
    reason: error.reason,
  });

const toolFailure = (error: Tools.ArchiveToolError) =>
  new ArchiveJobFailure({
    outcome:
      error.reason === "missing" ? "blocked" : error.reason === "timed-out" ? "retry" : "failed",
    reason: error.message,
  });

const fileFailure = () =>
  new ArchiveJobFailure({
    outcome: "retry",
    reason: "A file of the archive could not be read or written.",
  });

interface Medium {
  readonly id: string;
  readonly kind: ArchiveMediaKind;
  readonly name: string;
  readonly extractedText: string | null;
}

const readMedium = (database: NodeSqlite.DatabaseSync, mediaId: string): Medium | null => {
  const row = prepared(database, "SELECT kind, name, extracted_text FROM media WHERE id = ?").get(
    mediaId,
  );
  return row === undefined
    ? null
    : {
        id: mediaId,
        kind: row.kind as ArchiveMediaKind,
        name: row.name as string,
        extractedText: row.extracted_text as string | null,
      };
};

/** `mediaIds` are all files of one picture, or the one medium. */
const readChatAround = (
  database: NodeSqlite.DatabaseSync,
  snapshotId: string | null,
  mediaIds: ReadonlyArray<string>,
): { readonly sent: number; readonly lines: ReadonlyArray<Prompts.ChatLine> } => {
  const snapshot = resolveSnapshot(database, snapshotId ?? undefined);
  if (snapshot === null) return { sent: 0, lines: [] };
  const positions = prepared(
    database,
    `SELECT s.position FROM messages m
       JOIN snapshot_messages s ON s.message_id = m.id AND s.snapshot_id = ?
      WHERE m.media_id IN (SELECT value FROM json_each(?)) ORDER BY s.position`,
  )
    .all(snapshot.id, JSON.stringify(mediaIds))
    .map((row) => row.position as number);
  const around = prepared(
    database,
    `SELECT s.position, m.sent_at, m.text, m.media_id, m.media_kind,
            COALESCE(p.name, m.sender, '') AS name
       FROM snapshot_messages s JOIN messages m ON m.id = s.message_id
       LEFT JOIN people p ON p.key = m.person_key
      WHERE s.snapshot_id = ? AND s.position BETWEEN ? AND ? ORDER BY s.position`,
  );
  const lines = new Map<number, Prompts.ChatLine>();
  for (const position of positions.slice(0, REFERENCES_SHOWN)) {
    for (const row of around.all(
      snapshot.id,
      position - MESSAGES_AROUND,
      position + MESSAGES_AROUND,
    )) {
      lines.set(row.position as number, {
        time: row.sent_at as string,
        from: row.name as string,
        text: (row.text as string).slice(0, MESSAGE_MAX_CHARS),
        ...(row.media_kind === null
          ? {}
          : {
              attachment: mediaIds.includes(row.media_id as string)
                ? "this file"
                : (row.media_kind as string),
            }),
      });
    }
  }
  return {
    sent: positions.length,
    lines: [...lines].toSorted(([left], [right]) => left - right).map(([, line]) => line),
  };
};

const PictureCheckpoint = Schema.Struct({ first: Prompts.PictureAnswer });

const Scene = Schema.Struct({
  startMs: Schema.Number,
  endMs: Schema.Number,
  description: Schema.String,
});
const VideoCheckpoint = Schema.Struct({
  durationMs: Schema.NullOr(Schema.Number),
  hasSound: Schema.Boolean,
  frames: Schema.Array(Schema.Number),
  /** Frames whose description is in `scenes` already. */
  described: Schema.Number,
  lost: Schema.Number,
  scenes: Schema.Array(Scene),
  observations: Schema.Array(Schema.String),
  visibleText: Schema.Array(Schema.String),
});
type VideoCheckpoint = typeof VideoCheckpoint.Type;

const AudioCheckpoint = Schema.Struct({ transcriptId: Schema.String });

/** An older or foreign checkpoint starts the job over instead of failing it. */
const readCheckpoint = <S extends Schema.ConstraintDecoder<unknown>>(
  schema: S,
  value: unknown,
): S["Type"] | undefined => Option.getOrUndefined(Schema.decodeUnknownOption(schema)(value));

const TranscriptSegments = Schema.fromJsonString(
  Schema.Array(
    Schema.Struct({ startMs: Schema.Number, endMs: Schema.Number, text: Schema.String }),
  ),
);
const decodeSegments = Schema.decodeUnknownOption(TranscriptSegments);

const toScenes = (
  scenes: (typeof Prompts.VideoPartAnswer.Type)["scenes"],
  durationMs: number,
): ReadonlyArray<typeof Scene.Type> => {
  const within = (seconds: number) =>
    Math.round(Math.min(durationMs, Math.max(0, Number.isFinite(seconds) ? seconds * 1000 : 0)));
  return scenes.map((scene) => {
    const startMs = within(scene.startSeconds);
    return {
      startMs,
      endMs: Math.max(startMs, within(scene.endSeconds)),
      description: scene.description,
    };
  });
};

const AnalysisJson = Schema.fromJsonString(ArchiveMediaAnalysis);
const encodeAnalysis = Schema.encodeSync(AnalysisJson);
const decodeAnalysis = Schema.decodeUnknownOption(AnalysisJson);

export const makeMediaJobHandlers = Effect.gen(function* () {
  const archive = yield* ArchiveDatabase;
  const access = yield* ArchiveAccess.ArchiveAccess;
  const model = yield* ArchiveModel.ArchiveModel;
  const transcription = yield* makeTranscription;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const services = yield* Effect.context<
    FileSystem.FileSystem | Path.Path | ProcessRunner.ProcessRunner
  >();

  const tool = <A>(
    effect: Effect.Effect<
      A,
      Tools.ArchiveToolError,
      FileSystem.FileSystem | Path.Path | ProcessRunner.ProcessRunner
    >,
  ) => effect.pipe(Effect.provide(services), Effect.mapError(toolFailure));

  const use = <A>(appId: string, run: (database: NodeSqlite.DatabaseSync) => A) =>
    archive.use(appId, run).pipe(Effect.mapError(storageFailure));
  const transaction = <A>(appId: string, run: (database: NodeSqlite.DatabaseSync) => A) =>
    archive.transaction(appId, run).pipe(Effect.mapError(storageFailure));

  const temporaryDirectory = fileSystem
    .makeTempDirectoryScoped({ prefix: "t3-archive-media-" })
    .pipe(Effect.mapError(fileFailure));

  /** Null when the medium left the archive while its job waited: there is nothing to do any more. */
  const load = Effect.fnUntraced(function* (
    context: ArchiveJobContext,
    twins: ReadonlyArray<string> = [context.job.ref],
  ) {
    const { appId, job } = context;
    const medium = yield* use(appId, (database) => readMedium(database, twins[0]!));
    if (medium === null) return null;
    const source = archiveMediaFile(archive.paths(appId), medium.id);
    if (!(yield* fileSystem.exists(source).pipe(Effect.mapError(fileFailure)))) {
      return yield* new ArchiveJobFailure({
        outcome: "failed",
        reason: "The file is missing in the archive. Import the export again to restore it.",
      });
    }
    const chat = yield* use(appId, (database) => readChatAround(database, job.snapshotId, twins));
    return {
      ...medium,
      source,
      chat: chat.lines,
      facts: { kind: medium.kind, name: medium.name, sent: chat.sent },
    };
  });

  const planSections = Effect.fnUntraced(function* (context: ArchiveJobContext) {
    const snapshot = yield* use(context.appId, (database) =>
      resolveSnapshot(database, context.job.snapshotId ?? undefined),
    );
    if (snapshot !== null) yield* context.enqueue([planJob(snapshot.id)]);
  });

  const putAnalysis = (
    database: NodeSqlite.DatabaseSync,
    medium: Pick<Medium, "id" | "name">,
    analysis: ArchiveMediaAnalysis,
    updatedAt: string,
    extractedText = "",
  ) => {
    prepared(
      database,
      `INSERT INTO media_analysis (media_id, analysis, model, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT (media_id) DO UPDATE SET
         analysis = excluded.analysis, model = excluded.model, updated_at = excluded.updated_at`,
    ).run(medium.id, encodeAnalysis(analysis), analysis.model, updatedAt);
    indexSearch(
      database,
      "media",
      medium.id,
      [
        medium.name,
        analysis.summary,
        analysis.description,
        ...analysis.observations,
        analysis.visibleText,
        ...analysis.timeline.map((scene) => scene.description),
        extractedText,
      ].join("\n"),
    );
  };

  /** Gives every file of a picture the result one of them has. False when none has one yet. */
  const shareAnalysis = Effect.fnUntraced(function* (
    context: ArchiveJobContext,
    twins: ReadonlyArray<string>,
  ) {
    const updatedAt = DateTime.formatIso(yield* DateTime.now);
    const shared = yield* transaction(context.appId, (database) => {
      const stored = twins.map((id) => ({
        id,
        analysis: prepared(database, "SELECT analysis FROM media_analysis WHERE media_id = ?").get(
          id,
        )?.analysis,
      }));
      const known = stored.find(({ analysis }) => analysis !== undefined);
      const analysis = Option.getOrNull(decodeAnalysis(known?.analysis));
      if (analysis === null) return null;
      const without = stored.filter((twin) => twin.analysis === undefined);
      for (const { id } of without) {
        const medium = readMedium(database, id);
        if (medium !== null) putAnalysis(database, medium, analysis, updatedAt);
      }
      return without.length;
    });
    if (shared !== null && shared > 0) yield* planSections(context);
    return shared !== null;
  });

  const storeAnalysis = Effect.fnUntraced(function* (
    context: ArchiveJobContext,
    medium: Medium,
    answer: Prompts.MediaAnswer &
      Partial<Pick<ArchiveMediaAnalysis, "timeline" | "gaps">> & {
        readonly extractedText?: string | null;
      },
    facts: Partial<Tools.MediaFacts> = {},
  ) {
    const updatedAt = DateTime.formatIso(yield* DateTime.now);
    const analysis: ArchiveMediaAnalysis = {
      summary: answer.summary,
      description: answer.description,
      observations: answer.observations,
      interpretations: answer.interpretations,
      unreadable: answer.unreadable,
      visibleText: answer.visibleText,
      conversation: answer.conversation,
      timeline: answer.timeline ?? [],
      gaps: answer.gaps ?? [],
      model: context.settings.model,
    };
    yield* transaction(context.appId, (database) => {
      if (readMedium(database, medium.id) === null) return;
      putAnalysis(database, medium, analysis, updatedAt, answer.extractedText ?? "");
      prepared(
        database,
        `UPDATE media SET width = COALESCE(width, ?), height = COALESCE(height, ?),
                duration_ms = COALESCE(duration_ms, ?) WHERE id = ?`,
      ).run(facts.width ?? null, facts.height ?? null, facts.durationMs ?? null, medium.id);
    });
    yield* planSections(context);
  });

  const ask = <S extends Schema.Top>(
    { appId, settings }: ArchiveJobContext,
    schema: S,
    prompt: string,
    images: ReadonlyArray<string> = [],
  ) => model.json({ appId, settings, schema, prompt, images });

  const turns = yield* Semaphore.make(MODEL_CALLS_PER_APP);
  const makeLook = Effect.fnUntraced(function* <
    Answer extends { readonly id: number },
    File extends Prompts.PicturePromptFile,
  >(
    schema: Schema.Decoder<{ readonly items: ReadonlyArray<Answer> }>,
    prompt: (input: {
      readonly settings: ArchiveJobContext["settings"];
      readonly files: ReadonlyArray<File>;
    }) => string,
  ) {
    interface Look {
      readonly context: ArchiveJobContext;
      readonly file: File;
      readonly images: ReadonlyArray<string>;
    }
    const askFor = (looks: ReadonlyArray<Look>) => {
      const { context } = looks[0]!;
      return ask(
        context,
        schema,
        prompt({ settings: context.settings, files: looks.map(({ file }) => file) }),
        looks.flatMap(({ images }) => images),
      ).pipe(
        Effect.map(({ items }) =>
          looks.map((_, index) => items.find(({ id }) => id === index + 1)),
        ),
      );
    };
    const share = yield* makeSharedCalls({
      size: PICTURES_PER_CALL,
      gatherMs: GATHER_PICTURES_MS,
      turns,
      key: ({ context }: Look) => JSON.stringify([context.appId, context.settings]),
      run: (looks) =>
        askFor(looks).pipe(
          // One picture can spoil the answer about the others, so each is then asked about alone.
          Effect.catchIf(
            ({ outcome }) => outcome === "retry" && looks.length > 1,
            () => Effect.succeed([]),
          ),
        ),
    });
    return Effect.fnUntraced(function* (look: Look) {
      const found = (yield* share(look)) ?? (yield* turns.withPermit(askFor([look])))[0];
      if (found !== undefined) return found;
      return yield* new ArchiveJobFailure({
        outcome: "retry",
        reason: "The model's answer did not have the expected form.",
      });
    });
  });
  const lookAt = yield* makeLook(Prompts.PictureAnswers, Prompts.picturePrompt);
  const lookAgain = yield* makeLook(Prompts.PictureDetailAnswers, Prompts.pictureDetailPrompt);
  const converting = yield* Semaphore.make(PICTURES_CONVERTED_AT_ONCE);

  const sortPictures = yield* makePictureSorter;
  const looking = new Map<string, Semaphore.Semaphore>();
  /** One file of a picture at a time: the others then find its result. */
  const oneOfTwins = (key: string) => {
    let turn = looking.get(key);
    if (turn === undefined) {
      turn = Semaphore.makeUnsafe(1);
      looking.set(key, turn);
    }
    return turn.withPermit;
  };

  const image: ArchiveJobHandler = Effect.fn("ArchiveMediaJobs.image")(function* (context) {
    const { appId, job } = context;
    yield* sortPictures(archive, appId).pipe(
      Effect.provide(services),
      Effect.mapError(storageFailure),
    );
    const twins = yield* use(appId, (database) => twinsOf(database, job.ref));
    const work = shareAnalysis(context, twins).pipe(
      Effect.flatMap((known) => (known ? Effect.void : lookAtPicture(context, twins))),
    );
    yield* twins.length === 1 ? work : oneOfTwins(`${appId}:${twins[0]}`)(work);
  });

  const lookAtPicture = Effect.fnUntraced(function* (
    context: ArchiveJobContext,
    twins: ReadonlyArray<string>,
  ) {
    const medium = yield* load(context, twins);
    if (medium === null) return;
    const directory = yield* temporaryDirectory;
    const { paths } = yield* converting.withPermit(
      tool(Tools.preparePicture({ source: medium.source, directory })),
    );
    const base = { medium: medium.facts, chat: medium.chat };

    let first = readCheckpoint(PictureCheckpoint, context.job.checkpoint)?.first;
    if (first === undefined) {
      const { id: _, ...answer } = yield* lookAt({
        context,
        file: { ...base, pictures: paths.length },
        images: paths,
      });
      first = { ...answer, crops: answer.crops.slice(0, Prompts.MAX_CROPS) };
      yield* context.saveCheckpoint({ first });
    }
    const whole = paths[0];
    if (first.crops.length === 0 || whole === undefined) {
      yield* storeAnalysis(context, medium, first);
      yield* shareAnalysis(context, twins);
      return;
    }
    const crops = yield* Effect.forEach(first.crops, (region, index) =>
      converting.withPermit(
        tool(
          Tools.cropPicture({
            source: whole,
            region,
            target: path.join(directory, `region-${index}.jpg`),
          }),
        ),
      ),
    );
    const images = [whole, ...crops];
    const answer = yield* lookAgain({
      context,
      file: { ...base, pictures: images.length, first },
      images,
    });
    yield* storeAnalysis(context, medium, answer);
    yield* shareAnalysis(context, twins);
  }, Effect.scoped);

  const startVideo = Effect.fnUntraced(function* (context: ArchiveJobContext, source: string) {
    const facts = yield* tool(Tools.inspectMedia(source));
    if (facts.width === null) {
      return yield* new ArchiveJobFailure({
        outcome: "failed",
        reason: "This file has no picture track, so there is nothing to describe.",
      });
    }
    const scenes =
      facts.durationMs === null
        ? []
        : yield* Tools.findSceneChanges(source, facts.durationMs).pipe(
            Effect.catchIf(
              (error) => error.reason !== "missing",
              () => Effect.succeed([]),
            ),
            tool,
          );
    const start: VideoCheckpoint = {
      durationMs: facts.durationMs,
      hasSound: facts.hasSound,
      frames: facts.durationMs === null ? [0] : Tools.planVideoFrames(facts.durationMs, scenes),
      described: 0,
      lost: 0,
      scenes: [],
      observations: [],
      visibleText: [],
    };
    yield* transaction(context.appId, (database) =>
      prepared(
        database,
        "UPDATE media SET width = ?, height = ?, duration_ms = COALESCE(?, duration_ms) WHERE id = ?",
      ).run(facts.width, facts.height, facts.durationMs, context.job.ref),
    );
    if (facts.hasSound) {
      yield* context.enqueue([
        {
          kind: "audio",
          key: `audio:${context.job.ref}`,
          ref: context.job.ref,
          ...(context.job.snapshotId === null ? {} : { snapshotId: context.job.snapshotId }),
        },
      ]);
    }
    yield* context.saveCheckpoint(start);
    return start;
  });

  /** Frames a damaged file refuses are left out; only their number is kept for the gaps. */
  const takeFrames = (source: string, directory: string, timesMs: ReadonlyArray<number>) =>
    Effect.forEach(timesMs, (atMs) =>
      Tools.extractFrame({ source, atMs, target: path.join(directory, `frame-${atMs}.jpg`) }).pipe(
        Effect.map((file) => [{ atMs, file }]),
        Effect.catchIf(
          (error) => error.reason === "unreadable",
          () => Effect.succeed([]),
        ),
        tool,
      ),
    ).pipe(Effect.map((frames) => frames.flat()));

  const readVideoTranscript = (appId: string, mediaId: string) =>
    use(appId, (database) => {
      const job = prepared(database, "SELECT state FROM jobs WHERE key = ?").get(
        `audio:${mediaId}`,
      );
      const row = prepared(database, "SELECT segments FROM transcripts WHERE media_id = ?").get(
        mediaId,
      );
      return {
        active: job?.state === "queued" || job?.state === "running",
        segments:
          row === undefined ? null : Option.getOrElse(decodeSegments(row.segments), () => []),
      };
    });

  const video: ArchiveJobHandler = Effect.fn("ArchiveMediaJobs.video")(function* (context) {
    const medium = yield* load(context);
    if (medium === null) return;
    const { settings } = context;
    const directory = yield* temporaryDirectory;
    const start =
      readCheckpoint(VideoCheckpoint, context.job.checkpoint) ??
      (yield* startVideo(context, medium.source));
    const durationMs = start.durationMs ?? 0;
    const planned = start.frames.length;
    const parts = Math.ceil(planned / FRAMES_PER_CALL);
    const scenes = [...start.scenes];
    const observations = [...start.observations];
    const visibleText = [...start.visibleText];
    let lost = start.lost;

    // A short video fits one call, which then sees its frames, the sound and the chat together.
    const firstPart = parts > 1 ? start.described / FRAMES_PER_CALL : parts;
    for (let part = firstPart; part < parts; part += 1) {
      const from = part * FRAMES_PER_CALL;
      const timesMs = start.frames.slice(from, from + FRAMES_PER_CALL);
      const frames = yield* takeFrames(medium.source, directory, timesMs);
      lost += timesMs.length - frames.length;
      if (frames.length > 0) {
        const answer = yield* ask(
          context,
          Prompts.VideoPartAnswer,
          Prompts.videoPartPrompt({
            settings,
            timesMs: frames.map((frame) => frame.atMs),
            durationMs,
            part: part + 1,
            parts,
            before: scenes.at(-1)?.description,
          }),
          frames.map((frame) => frame.file),
        );
        scenes.push(...toScenes(answer.scenes, durationMs));
        observations.push(...answer.observations);
        if (answer.visibleText !== "") visibleText.push(answer.visibleText);
      }
      yield* context.saveCheckpoint({
        ...start,
        described: from + FRAMES_PER_CALL,
        lost,
        scenes,
        observations,
        visibleText,
      } satisfies VideoCheckpoint);
      yield* Effect.forEach(frames, (frame) => fileSystem.remove(frame.file), {
        discard: true,
      }).pipe(Effect.ignore);
    }

    const sound = yield* readVideoTranscript(context.appId, medium.id);
    if (sound.active) {
      return yield* new ArchiveJobFailure({
        outcome: "defer",
        reason: "Waiting for the transcript of this video.",
        retryAfterMs: WAIT_FOR_TRANSCRIPT_MS,
      });
    }
    const frames = parts > 1 ? [] : yield* takeFrames(medium.source, directory, start.frames);
    if (parts === 1) lost = planned - frames.length;
    const shown = planned - lost;
    if (shown === 0) {
      return yield* new ArchiveJobFailure({
        outcome: "failed",
        reason: "No picture of this video could be read. The file may be damaged.",
      });
    }
    const gaps = [
      start.durationMs === null
        ? "The length of the video could not be read, so only its first picture was looked at."
        : `${shown} single pictures of the video were looked at, on average one every ${(durationMs / 1000 / shown).toFixed(1)} seconds. What happens only between them is not covered.`,
      ...(lost > 0 ? [`${lost} of the planned pictures could not be read.`] : []),
      ...(start.hasSound
        ? sound.segments === null
          ? ["There is no transcript of the sound."]
          : ["Music and noises are not covered, only speech."]
        : ["The video has no sound."]),
    ];
    const input: Prompts.VideoPromptInput = {
      settings,
      medium: medium.facts,
      durationMs,
      chat: medium.chat,
      transcript: limitTranscript(sound.segments),
      gaps,
    };
    const facts = { durationMs: start.durationMs };
    if (parts > 1) {
      const answer = yield* ask(
        context,
        Prompts.VideoAnswer,
        Prompts.wholeVideoPrompt({
          ...input,
          scenes: scenes.map((scene) => ({
            at: `${Prompts.formatMoment(scene.startMs)}-${Prompts.formatMoment(scene.endMs)}`,
            description: scene.description,
          })),
          observations,
          visibleText,
        }),
      );
      return yield* storeAnalysis(
        context,
        medium,
        { ...answer, timeline: scenes, gaps: answer.gaps.length > 0 ? answer.gaps : gaps },
        facts,
      );
    }
    const answer = yield* ask(
      context,
      Prompts.ShortVideoAnswer,
      Prompts.shortVideoPrompt({ ...input, timesMs: frames.map((frame) => frame.atMs) }),
      frames.map((frame) => frame.file),
    );
    yield* storeAnalysis(
      context,
      medium,
      {
        ...answer,
        timeline: toScenes(answer.scenes, durationMs),
        gaps: answer.gaps.length > 0 ? answer.gaps : gaps,
      },
      facts,
    );
  }, Effect.scoped);

  const removeAtProvider = Effect.fnUntraced(function* (
    context: ArchiveJobContext,
    apiKey: string,
    transcriptId: string,
  ) {
    yield* transcription.remove(apiKey, transcriptId).pipe(
      Effect.mapError((failure) =>
        failure.outcome === "retry"
          ? new ArchiveJobFailure({
              outcome: "retry",
              reason:
                "AssemblyAI has not confirmed that it deleted its copy of a recording. Retry to ask again.",
            })
          : failure,
      ),
    );
    yield* use(context.appId, (database) =>
      prepared(database, "UPDATE transcripts SET provider_deleted = 1 WHERE provider_ref = ?").run(
        transcriptId,
      ),
    );
  });

  const transcriptionKey = Effect.fnUntraced(function* (appId: string) {
    const apiKey = yield* access
      .credential(appId, AGENT_ARCHIVE_TRANSCRIPTION_CREDENTIAL)
      .pipe(Effect.mapError(storageFailure));
    if (apiKey !== undefined && apiKey.trim() !== "") return apiKey;
    return yield* new ArchiveJobFailure({
      outcome: "blocked",
      reason: `Enter your AssemblyAI key as ${AGENT_ARCHIVE_TRANSCRIPTION_CREDENTIAL} in the app's settings, then retry.`,
    });
  });

  const audio: ArchiveJobHandler = Effect.fn("ArchiveMediaJobs.audio")(function* (context) {
    const { appId, job } = context;
    if (isForgetJob(job)) {
      return yield* removeAtProvider(context, yield* transcriptionKey(appId), job.ref);
    }
    const medium = yield* load(context);
    if (medium === null) return;
    const stored = yield* use(appId, (database) =>
      prepared(
        database,
        "SELECT provider_ref, provider_deleted FROM transcripts WHERE media_id = ?",
      ).get(medium.id),
    );
    if (stored !== undefined && (stored.provider_deleted === 1 || stored.provider_ref === null)) {
      return;
    }
    const apiKey = yield* transcriptionKey(appId);
    if (stored !== undefined) {
      return yield* removeAtProvider(context, apiKey, stored.provider_ref as string);
    }
    const directory = yield* temporaryDirectory;
    const result = yield* transcription.transcribe({
      apiKey,
      file:
        medium.kind === "video"
          ? tool(
              Tools.extractSound({
                source: medium.source,
                target: path.join(directory, "sound.flac"),
              }),
            )
          : Effect.succeed(medium.source),
      transcriptId: readCheckpoint(AudioCheckpoint, job.checkpoint)?.transcriptId,
      saveTranscriptId: (transcriptId) =>
        context.saveCheckpoint(transcriptId === null ? null : { transcriptId }),
    });
    const updatedAt = DateTime.formatIso(yield* DateTime.now);
    yield* transaction(appId, (database) => {
      if (readMedium(database, medium.id) === null) return;
      prepared(
        database,
        `INSERT INTO transcripts (media_id, text, language, segments, provider_ref, provider_deleted, updated_at)
         VALUES (?, ?, ?, ?, ?, 0, ?)
         ON CONFLICT (media_id) DO UPDATE SET
           text = excluded.text, language = excluded.language, segments = excluded.segments,
           provider_ref = excluded.provider_ref, provider_deleted = 0, updated_at = excluded.updated_at`,
      ).run(
        medium.id,
        result.text,
        result.language,
        JSON.stringify(result.segments),
        result.transcriptId,
        updatedAt,
      );
      prepared(
        database,
        "UPDATE media SET duration_ms = COALESCE(duration_ms, ?) WHERE id = ?",
      ).run(result.durationMs, medium.id);
      indexSearch(database, "transcript", medium.id, result.text);
    });
    yield* planSections(context);
    yield* removeAtProvider(context, apiKey, result.transcriptId);
  }, Effect.scoped);

  /** Everything a file says about itself without opening it in any program. */
  const readLocally = Effect.fnUntraced(function* (source: string) {
    const facts = yield* Tools.readFileFacts(source).pipe(
      Effect.provide(services),
      Effect.mapError(fileFailure),
    );
    const base = { type: facts.type, sizeBytes: facts.sizeBytes, strings: false };
    if (Tools.isPdf(facts)) {
      const read = yield* tool(
        Tools.readPdfPages(source).pipe(
          Effect.map((pages) => ({ pages, problem: null })),
          Effect.catchIf(
            (error) => error.reason !== "missing",
            (error) =>
              Effect.succeed({
                pages: [],
                problem: error.protected
                  ? "The PDF is protected with a password, so its contents could not be read."
                  : "The PDF could not be read. It may be damaged.",
              }),
          ),
        ),
      );
      const scanned = read.pages.flatMap((page, index) =>
        page.length < MIN_PAGE_TEXT_CHARS ? [index + 1] : [],
      );
      return {
        ...base,
        text: read.pages.filter((page) => page !== "").join("\n\n"),
        stored: true,
        scanned,
        gaps: read.problem === null ? [] : [read.problem],
      };
    }
    if (Tools.isContactCard(facts)) {
      const card =
        facts.complete || facts.sizeBytes > MAX_CARD_BYTES
          ? facts.text
          : yield* fileSystem.readFileString(source).pipe(Effect.mapError(fileFailure));
      return {
        ...base,
        type: "contact card",
        text: Tools.readContactCards(card),
        stored: true,
        scanned: [],
        gaps: [],
      };
    }
    return {
      ...base,
      strings: !facts.isText,
      text: facts.isText ? facts.text : facts.text.slice(0, STRINGS_PROMPT_MAX_CHARS),
      stored: facts.isText,
      scanned: [],
      gaps: [
        ...(facts.isText
          ? []
          : ["Only the kind of this file and readable strings in it are known, not its contents."]),
        ...(facts.complete ? [] : ["Only the beginning of this file was read."]),
      ],
    };
  });

  const document: ArchiveJobHandler = Effect.fn("ArchiveMediaJobs.document")(function* (context) {
    const medium = yield* load(context);
    if (medium === null) return;
    const file = yield* readLocally(medium.source);
    const extractedText = file.stored && file.text !== "" ? file.text : null;
    yield* use(context.appId, (database) =>
      prepared(database, "UPDATE media SET extracted_text = ? WHERE id = ?").run(
        extractedText,
        medium.id,
      ),
    );
    const directory = yield* temporaryDirectory;
    const pages = file.scanned.slice(0, MAX_SCANNED_PAGES);
    const pictures = yield* Effect.forEach(pages, (page) =>
      tool(Tools.renderPdfPage({ source: medium.source, page, directory })),
    );
    const gaps = [
      ...file.gaps,
      ...(file.scanned.length > pages.length
        ? [
            `${file.scanned.length} pages have no text of their own. Only the first ${pages.length} of them were looked at as pictures.`,
          ]
        : []),
      ...(file.text.length > DOCUMENT_PROMPT_MAX_CHARS
        ? ["The text is longer than one description can cover. Only its beginning was used."]
        : []),
    ];
    const answer = yield* ask(
      context,
      Prompts.MediaAnswer,
      Prompts.documentPrompt({
        settings: context.settings,
        medium: medium.facts,
        chat: medium.chat,
        type: file.type,
        sizeBytes: file.sizeBytes,
        text: file.text.slice(0, DOCUMENT_PROMPT_MAX_CHARS),
        strings: file.strings,
        pages,
        gaps,
      }),
      pictures,
    );
    yield* storeAnalysis(context, medium, { ...answer, gaps, extractedText });
  }, Effect.scoped);

  const issue: ArchiveJobHandler = Effect.fn("ArchiveMediaJobs.issue")(function* (context) {
    const { appId, job } = context;
    for (;;) {
      const open = yield* use(appId, (database) => readOpenIssues(database, job.ref));
      if (open.length === 0) return;
      if (open.some((item) => item.waiting)) {
        return yield* new ArchiveJobFailure({
          outcome: "defer",
          reason: "Waiting for the descriptions of the files in question.",
          retryAfterMs: WAIT_FOR_MEDIA_MS,
        });
      }
      const { items } = yield* ask(
        context,
        Prompts.IssuesAnswer,
        Prompts.issuesPrompt({
          settings: context.settings,
          items: open.map(({ waiting: _, ...item }) => item),
        }),
      );
      yield* transaction(appId, (database) => {
        const save = prepared(database, "UPDATE issues SET state = ?, note = ? WHERE id = ?");
        for (const item of open) {
          const answer = items.find((candidate) => candidate.id === item.id);
          const note = answer?.assignment.trim() ?? "";
          save.run(
            answer?.assigned && note !== "" ? "resolved" : "unresolvable",
            note === "" ? null : note,
            item.id,
          );
        }
      });
    }
  });

  return { image, video, audio, document, other: document, issue };
});

const limitTranscript = (
  segments: ReadonlyArray<{ readonly startMs: number; readonly text: string }> | null,
) => {
  if (segments === null) return null;
  let left = TRANSCRIPT_PROMPT_MAX_CHARS;
  return segments.flatMap((segment) => {
    left -= segment.text.length;
    return left < 0 ? [] : [{ at: Prompts.formatMoment(segment.startMs), text: segment.text }];
  });
};

const IssueContext = Schema.fromJsonString(
  Schema.Struct({
    mediaIds: Schema.optionalKey(Schema.Array(Schema.String)),
    before: Schema.optionalKey(Schema.String),
    after: Schema.optionalKey(Schema.String),
  }),
);
const decodeIssueContext = Schema.decodeUnknownOption(IssueContext);

const readOpenIssues = (database: NodeSqlite.DatabaseSync, snapshotId: string) =>
  prepared(
    database,
    `SELECT id, kind, raw, context, sent_at FROM issues
      WHERE snapshot_id = ? AND state = 'open' ORDER BY id LIMIT ${ISSUES_PER_CALL}`,
  )
    .all(snapshotId)
    .map((row) => {
      const context = Option.getOrUndefined(decodeIssueContext(row.context));
      const files = (context?.mediaIds ?? []).flatMap((mediaId) => {
        const file = prepared(
          database,
          `SELECT media.name, media.kind, json_extract(a.analysis, '$.summary') AS summary,
                  EXISTS (SELECT 1 FROM jobs j WHERE j.ref = media.id
                           AND j.state IN ('queued', 'running')) AS waiting
             FROM media LEFT JOIN media_analysis a ON a.media_id = media.id WHERE media.id = ?`,
        ).get(mediaId);
        return file === undefined ? [] : [file];
      });
      return {
        id: row.id as number,
        kind: row.kind as string,
        raw: (row.raw as string).slice(0, ISSUE_MAX_CHARS),
        ...(row.sent_at === null ? {} : { sentAt: row.sent_at as string }),
        ...(context?.before === undefined
          ? {}
          : { before: context.before.slice(0, ISSUE_MAX_CHARS) }),
        ...(context?.after === undefined ? {} : { after: context.after.slice(0, ISSUE_MAX_CHARS) }),
        files: files.map((file) => ({
          name: file.name as string,
          kind: file.kind as string,
          ...(file.summary === null ? {} : { description: file.summary as string }),
        })),
        waiting: files.some((file) => file.waiting === 1),
      };
    });
