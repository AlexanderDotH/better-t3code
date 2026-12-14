import type { ArchiveTranscript } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import { HttpClient, HttpClientRequest, type HttpClientResponse } from "effect/http";

import { ArchiveJobFailure } from "./ArchiveJobs.ts";

/** The EU endpoint keeps recordings and transcripts in the European Union. */
const ENDPOINT = "https://api.eu.assemblyai.com/v2";
/** The second model takes the languages the first one lacks. */
const SPEECH_MODELS = ["assemblyai-stt-3-7", "universal-2"];
const REQUEST_TIMEOUT = "1 minute";
const UPLOAD_TIMEOUT = "30 minutes";
const FIRST_POLL_MS = 3_000;
const LONGEST_POLL_MS = 20_000;
const GIVE_UP_AFTER_MS = 3 * 60 * 60_000;
const DELETE_RETRY_MS = [2_000, 10_000];
const DEFAULT_RATE_WAIT_MS = 60_000;
const REQUEST_LIMIT_WAIT_MS = 5 * 60_000;
const NO_CREDIT_WAIT_MS = 60 * 60_000;

const Upload = Schema.Struct({ upload_url: Schema.String });
const Submitted = Schema.Struct({ id: Schema.String });
const Transcript = Schema.Struct({
  status: Schema.String,
  error: Schema.optionalKey(Schema.NullOr(Schema.String)),
  text: Schema.optionalKey(Schema.NullOr(Schema.String)),
  language_code: Schema.optionalKey(Schema.NullOr(Schema.String)),
  audio_duration: Schema.optionalKey(Schema.NullOr(Schema.Number)),
  words: Schema.optionalKey(
    Schema.NullOr(
      Schema.Array(
        Schema.Struct({ text: Schema.String, start: Schema.Number, end: Schema.Number }),
      ),
    ),
  ),
});
const ErrorBody = Schema.Struct({ error: Schema.String });

interface TranscriptionResult extends Pick<ArchiveTranscript, "text" | "language" | "segments"> {
  readonly transcriptId: string;
  readonly durationMs: number | null;
}

const SILENT = /no spoken audio|duration is too short/i;
const FINAL_ERRORS: ReadonlyArray<readonly [pattern: RegExp, reason: string]> = [
  [/no audio stream/i, "AssemblyAI found no sound in this file."],
  [/transcoding failed/i, "AssemblyAI cannot read the sound format of this file."],
  [/max_content_length/i, "This recording is larger than AssemblyAI accepts."],
];

const retry = (reason: string) => new ArchiveJobFailure({ outcome: "retry", reason });
const unreachable = () => retry("AssemblyAI could not be reached.");

type Word = NonNullable<(typeof Transcript.Type)["words"]>[number];
const PAUSE_MS = 1_200;
const LONGEST_SEGMENT_MS = 30_000;

/** Joins words to sentences: a new segment starts after punctuation, a pause or 30 seconds. */
export const segmentsOf = (words: ReadonlyArray<Word>): ArchiveTranscript["segments"] => {
  const segments: Array<{ startMs: number; endMs: number; text: string }> = [];
  for (const word of words) {
    const startMs = Math.max(0, Math.round(word.start));
    const endMs = Math.max(startMs, Math.round(word.end));
    const open = segments.at(-1);
    if (
      open === undefined ||
      /[.!?…]$/.test(open.text) ||
      startMs - open.endMs > PAUSE_MS ||
      endMs - open.startMs > LONGEST_SEGMENT_MS
    ) {
      segments.push({ startMs, endMs, text: word.text });
    } else {
      open.endMs = endMs;
      open.text += ` ${word.text}`;
    }
  }
  return segments;
};

const errorText = (response: HttpClientResponse.HttpClientResponse) =>
  response.json.pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(ErrorBody)),
    Effect.map((body) => body.error),
    Effect.orElseSucceed(() => ""),
  );

/** What a refused request means for the queue. The provider's own text never reaches the user. */
const refusal = Effect.fnUntraced(function* (response: HttpClientResponse.HttpClientResponse) {
  const { status } = response;
  if (status === 401) {
    return new ArchiveJobFailure({
      outcome: "blocked",
      reason:
        "AssemblyAI rejected the key in ASSEMBLYAI_API_KEY. Enter a valid key in the app's settings, then retry.",
    });
  }
  const error = yield* errorText(response);
  if (status === 402 || /balance|top up|insufficient/i.test(error)) {
    return new ArchiveJobFailure({
      outcome: "rate-limited",
      reason:
        "The AssemblyAI account has no credit left. Top it up at AssemblyAI. The archive tries again every hour.",
      retryAfterMs: NO_CREDIT_WAIT_MS,
    });
  }
  if (status === 429 || (status === 403 && !/uploaded file/i.test(error))) {
    const seconds = Number(response.headers["retry-after"]);
    return new ArchiveJobFailure({
      outcome: "rate-limited",
      reason: "AssemblyAI accepts no more requests for now. The archive goes on by itself.",
      retryAfterMs:
        Number.isFinite(seconds) && seconds > 0
          ? seconds * 1000
          : status === 429
            ? DEFAULT_RATE_WAIT_MS
            : REQUEST_LIMIT_WAIT_MS,
    });
  }
  return retry(`AssemblyAI answered with an error (status ${status}).`);
});

/** The provider answers 400 for an id it does not know. */
const isMissing = (response: HttpClientResponse.HttpClientResponse) =>
  response.status === 404
    ? Effect.succeed(true)
    : response.status === 400
      ? errorText(response).pipe(Effect.map((error) => /not found/i.test(error)))
      : Effect.succeed(false);

export const makeTranscription = Effect.gen(function* () {
  const http = yield* HttpClient.HttpClient;
  const fileSystem = yield* FileSystem.FileSystem;

  const send = <A>(
    apiKey: string,
    request: HttpClientRequest.HttpClientRequest,
    use: (response: HttpClientResponse.HttpClientResponse) => Effect.Effect<A, ArchiveJobFailure>,
    timeout: Duration.Input = REQUEST_TIMEOUT,
  ): Effect.Effect<A, ArchiveJobFailure> =>
    http
      .execute(HttpClientRequest.setHeader(request, "authorization", apiKey))
      .pipe(
        Effect.mapError(unreachable),
        Effect.flatMap(use),
        Effect.timeoutOrElse({ duration: timeout, orElse: () => Effect.fail(unreachable()) }),
      );

  const read =
    <S extends Schema.ConstraintDecoder<unknown>>(schema: S) =>
    (response: HttpClientResponse.HttpClientResponse) =>
      response.status >= 200 && response.status < 300
        ? response.json.pipe(
            Effect.flatMap(Schema.decodeUnknownEffect(schema)),
            Effect.mapError(() => retry("AssemblyAI sent an answer that could not be read.")),
          )
        : refusal(response).pipe(Effect.flatMap(Effect.fail));

  /** Succeeds only when the provider confirmed it, or no longer knows the transcript. */
  const deleteOnce = Effect.fn("ArchiveTranscription.deleteOnce")(function* (
    apiKey: string,
    transcriptId: string,
  ) {
    yield* send(
      apiKey,
      HttpClientRequest.delete(`${ENDPOINT}/transcript/${encodeURIComponent(transcriptId)}`),
      Effect.fnUntraced(function* (response) {
        if (response.status >= 200 && response.status < 300) return;
        if (yield* isMissing(response)) return;
        return yield* yield* refusal(response);
      }),
    );
  });

  /** Removes the recording and the transcript at AssemblyAI, with two more tries. */
  const remove = Effect.fn("ArchiveTranscription.remove")(function* (
    apiKey: string,
    transcriptId: string,
  ) {
    const attempt = deleteOnce(apiKey, transcriptId);
    yield* DELETE_RETRY_MS.reduce(
      (tries, wait) =>
        tries.pipe(
          Effect.catchIf(
            (failure) => failure.outcome === "retry",
            () => Effect.sleep(wait).pipe(Effect.andThen(attempt)),
          ),
        ),
      attempt,
    );
  });

  const upload = (apiKey: string, file: string) =>
    send(
      apiKey,
      HttpClientRequest.post(`${ENDPOINT}/upload`).pipe(
        HttpClientRequest.bodyStream(fileSystem.stream(file), {
          contentType: "application/octet-stream",
        }),
      ),
      read(Upload),
      UPLOAD_TIMEOUT,
    );

  const submit = (apiKey: string, audioUrl: string) =>
    HttpClientRequest.post(`${ENDPOINT}/transcript`).pipe(
      HttpClientRequest.bodyJson({
        audio_url: audioUrl,
        speech_models: SPEECH_MODELS,
        language_detection: true,
        // Without this a silent recording is an error. It completes with an empty text instead.
        language_detection_options: { on_no_speech_detected: "fallback", fallback_language: "en" },
      }),
      Effect.mapError(unreachable),
      Effect.flatMap((request) => send(apiKey, request, read(Submitted))),
    );

  /**
   * Transcribes one recording. `saveTranscriptId` runs right after the paid request, so an
   * interrupted job goes on with `transcriptId` and does not pay again; it gets null when the
   * provider lost or refused that transcript.
   */
  const transcribe = Effect.fn("ArchiveTranscription.transcribe")(function* <E, R>(input: {
    readonly apiKey: string;
    readonly file: Effect.Effect<string, E, R>;
    readonly transcriptId: string | undefined;
    readonly saveTranscriptId: (id: string | null) => Effect.Effect<void, E>;
  }): Effect.fn.Return<TranscriptionResult, ArchiveJobFailure | E, R> {
    const { apiKey } = input;
    let transcriptId = input.transcriptId;
    if (transcriptId === undefined) {
      const { upload_url } = yield* upload(apiKey, yield* input.file);
      transcriptId = yield* Effect.uninterruptibleMask((restore) =>
        restore(submit(apiKey, upload_url)).pipe(
          Effect.map(({ id }) => id),
          Effect.tap(input.saveTranscriptId),
        ),
      );
    }
    const startedAt = DateTime.toEpochMillis(yield* DateTime.now);
    for (let wait = FIRST_POLL_MS; ; wait = Math.min(LONGEST_POLL_MS, wait * 1.5)) {
      const transcript = yield* send(
        apiKey,
        HttpClientRequest.get(`${ENDPOINT}/transcript/${encodeURIComponent(transcriptId)}`),
        (response) =>
          isMissing(response).pipe(
            Effect.flatMap((missing) =>
              missing ? Effect.succeed(null) : read(Transcript)(response),
            ),
          ),
      );
      if (transcript === null) {
        yield* input.saveTranscriptId(null);
        return yield* retry("AssemblyAI no longer knows this transcription. It starts again.");
      }
      if (transcript.status === "completed") {
        const text = transcript.text?.trim() ?? "";
        return {
          transcriptId,
          text,
          // The fallback language of a silent recording says nothing about it.
          language: text === "" ? null : (transcript.language_code ?? null),
          segments: segmentsOf(transcript.words ?? []),
          durationMs:
            transcript.audio_duration == null ? null : Math.round(transcript.audio_duration * 1000),
        };
      }
      if (transcript.status === "error") {
        const error = transcript.error ?? "";
        if (SILENT.test(error)) {
          return { transcriptId, text: "", language: null, segments: [], durationMs: null };
        }
        const final = FINAL_ERRORS.find(([pattern]) => pattern.test(error));
        yield* remove(apiKey, transcriptId).pipe(Effect.ignore);
        yield* input.saveTranscriptId(null);
        return yield* final === undefined
          ? retry("AssemblyAI could not transcribe this recording.")
          : new ArchiveJobFailure({ outcome: "failed", reason: final[1] });
      }
      if (DateTime.toEpochMillis(yield* DateTime.now) - startedAt > GIVE_UP_AFTER_MS) {
        return yield* retry("AssemblyAI has not finished this transcription yet.");
      }
      yield* Effect.sleep(wait);
    }
  });

  return { transcribe, remove };
});
