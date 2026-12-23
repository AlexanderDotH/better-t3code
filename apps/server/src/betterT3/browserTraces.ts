import { decodeOtlpTraceRecords } from "@t3tools/shared/observability";
import * as Effect from "effect/Effect";
import { cast } from "effect/Function";
import { HttpServerResponse } from "effect/http";
import type * as OtlpTracer from "effect/observability/OtlpTracer";
import * as Schema from "effect/Schema";

class InvalidBrowserTracesError extends Schema.TaggedError<InvalidBrowserTracesError>()(
  "InvalidBrowserTracesError",
  { cause: Schema.Defect() },
) {}

const OtlpTraceEnvelope = Schema.Struct({
  resourceSpans: Schema.Array(Schema.Struct({ scopeSpans: Schema.Array(Schema.Unknown) })),
});
const decodeOtlpTraceEnvelope = Schema.decodeUnknownEffect(OtlpTraceEnvelope);

/** The answer to a browser that sent no usable traces, or `null` when they can be recorded. */
export const refuseInvalidTraces = Effect.fn("BrowserTraces.refuseInvalidTraces")(function* (
  body: unknown,
) {
  return yield* decodeOtlpTraceEnvelope(body).pipe(
    Effect.mapError((cause) => new InvalidBrowserTracesError({ cause })),
    Effect.andThen(
      Effect.try({
        try: () => decodeOtlpTraceRecords(cast<unknown, OtlpTracer.TraceData>(body)),
        catch: (cause) => new InvalidBrowserTracesError({ cause }),
      }),
    ),
    Effect.as(null),
    Effect.catch((cause) =>
      Effect.logWarning("Rejected invalid browser OTLP traces", { cause }).pipe(
        Effect.as(HttpServerResponse.text("Invalid trace payload.", { status: 400 })),
      ),
    ),
  );
});
