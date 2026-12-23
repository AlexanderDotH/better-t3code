import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { NonNegativeInt, ThreadId } from "../baseSchemas.ts";

export const ResourceProtectionState = Schema.Literals([
  "normal",
  "waiting",
  "throttled",
  "recovering",
  "unavailable",
]);
export type ResourceProtectionState = typeof ResourceProtectionState.Type;

export const RESOURCE_PROTECTION_MAX_AFFECTED_THREAD_IDS = 256;

const ResourceProtectionAffectedThreadIds = Schema.Array(ThreadId).check(
  Schema.isMaxLength(RESOURCE_PROTECTION_MAX_AFFECTED_THREAD_IDS),
);

/**
 * Ephemeral server authority for admission and provider throttling state.
 * Producers select the first bounded unique IDs in policy order and set the
 * truncation flag when further affected threads exist. Decoding rejects an
 * oversized array and never slices it silently.
 */
export const ResourceProtectionSnapshot = Schema.Struct({
  state: ResourceProtectionState,
  totalMemoryBytes: NonNegativeInt,
  availableMemoryBytes: NonNegativeInt,
  reservedMemoryBytes: NonNegativeInt,
  coreReserveBytes: NonNegativeInt,
  waitingStarts: NonNegativeInt,
  affectedThreadIds: ResourceProtectionAffectedThreadIds,
  affectedThreadIdsTruncated: Schema.Boolean.pipe(
    Schema.withDecodingDefault(Effect.succeed(false)),
  ),
});
export type ResourceProtectionSnapshot = typeof ResourceProtectionSnapshot.Type;
