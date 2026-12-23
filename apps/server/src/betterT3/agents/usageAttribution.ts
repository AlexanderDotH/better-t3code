import {
  type UsageBucket,
  UsageCallKind,
  UsageContextDiagnostics,
  type UsageProject,
  type UsageSpeed,
} from "@t3tools/contracts";
import type { UsageRecord } from "@t3tools/provider-core/server/usage";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import type { SerializedRecord } from "../../usage/usageScanCache.ts";

export interface BetterT3UsageFields {
  readonly speed?: UsageSpeed;
  readonly callKind?: UsageCallKind;
  readonly project?: UsageProject;
  readonly diagnostics?: UsageContextDiagnostics;
}

/** What splits a bucket besides upstream's day, provider, model and source. */
export interface BetterT3UsageAttribution {
  readonly speed?: UsageSpeed | undefined;
  readonly callKind?: UsageCallKind | undefined;
  readonly project?: UsageProject | undefined;
}

export interface BetterT3UsageBucket {
  readonly speed: UsageSpeed | undefined;
  readonly project: UsageProject | undefined;
  callKind: UsageCallKind | undefined;
  diagnostics?: UsageContextDiagnostics;
}

export type BetterT3ProjectFor = (record: UsageRecord) => UsageProject | undefined;

export const betterT3AttributionOf = (
  record: UsageRecord,
  project: UsageProject | undefined,
): BetterT3UsageAttribution => ({
  // A Codex turn whose service tier is still unknown has no speed to split by yet.
  speed: record.unresolvedServiceTierTurnId === undefined ? record.speed : undefined,
  callKind: record.callKind,
  project,
});

/** Ends a bucket key, after upstream's parts. */
export const betterT3AttributionKey = ({ speed, callKind, project }: BetterT3UsageAttribution) =>
  `\u0000${callKind ?? "unknown"}\u0000${speed ?? ""}\u0000${project?.id ?? ""}`;

export const betterT3BucketFields = (
  attribution: BetterT3UsageAttribution,
): BetterT3UsageBucket => ({
  speed: attribution.speed,
  project: attribution.project,
  callKind: attribution.callKind,
});

export const holdsBetterT3Attribution = (
  bucket: BetterT3UsageBucket,
  attribution: BetterT3UsageAttribution,
) =>
  (bucket.callKind ?? "unknown") === (attribution.callKind ?? "unknown") &&
  bucket.speed === attribution.speed &&
  bucket.project?.id === attribution.project?.id;

/** An unset kind and "unknown" share a bucket, which reports the kind once one record has it. */
export function joinBetterT3Bucket<Bucket extends BetterT3UsageBucket>(
  bucket: Bucket,
  attribution: BetterT3UsageAttribution,
): Bucket {
  if (attribution.callKind !== undefined) bucket.callKind = attribution.callKind;
  return bucket;
}

export function* withoutBetterT3Keys<Bucket extends BetterT3UsageBucket>(
  buckets: ReadonlyMap<string, Bucket>,
): Generator<readonly [string, Bucket]> {
  for (const [key, bucket] of buckets) {
    yield [key.slice(0, -betterT3AttributionKey(bucket).length), bucket];
  }
}

export const betterT3UsageFields = (bucket: BetterT3UsageBucket): BetterT3UsageFields => ({
  ...(bucket.speed === undefined ? {} : { speed: bucket.speed }),
  ...(bucket.callKind === undefined ? {} : { callKind: bucket.callKind }),
  ...(bucket.project === undefined ? {} : { project: bucket.project }),
  ...(bucket.diagnostics === undefined ? {} : { diagnostics: bucket.diagnostics }),
});

export const compareBetterT3CallKind = (left: UsageBucket, right: UsageBucket) =>
  (left.callKind ?? "unknown").localeCompare(right.callKind ?? "unknown");

export function mergeBetterT3Diagnostics(
  bucket: BetterT3UsageBucket,
  input: UsageContextDiagnostics | undefined,
): void {
  if (input === undefined) return;
  const current = bucket.diagnostics;
  bucket.diagnostics = {
    nativeForks: (current?.nativeForks ?? 0) + input.nativeForks,
    compactHandoffs: (current?.compactHandoffs ?? 0) + input.compactHandoffs,
    totalHandoffChars: (current?.totalHandoffChars ?? 0) + input.totalHandoffChars,
    compactionEvents: (current?.compactionEvents ?? 0) + input.compactionEvents,
    maxContextTokens: Math.max(current?.maxContextTokens ?? 0, input.maxContextTokens),
    instructionChars: (current?.instructionChars ?? 0) + (input.instructionChars ?? 0),
    memoryInjectionChars: (current?.memoryInjectionChars ?? 0) + (input.memoryInjectionChars ?? 0),
    toolSchemaChars: (current?.toolSchemaChars ?? 0) + (input.toolSchemaChars ?? 0),
    subagentResultChars: (current?.subagentResultChars ?? 0) + (input.subagentResultChars ?? 0),
    toolDigestChars: (current?.toolDigestChars ?? 0) + (input.toolDigestChars ?? 0),
    autoRoutingChars: (current?.autoRoutingChars ?? 0) + (input.autoRoutingChars ?? 0),
  };
}

/** Columns a saved record has after upstream's `modelCalls`. */
export type BetterT3UsageColumns = readonly [
  callKind?: UsageCallKind | null,
  diagnostics?: UsageContextDiagnostics | null,
];

export const withBetterT3Columns =
  (serialize: (record: UsageRecord) => SerializedRecord) =>
  (record: UsageRecord): SerializedRecord => {
    const row = serialize(record);
    if (record.callKind === undefined && record.diagnostics === undefined) return row;
    return [
      row[0],
      row[1],
      row[2],
      row[3],
      row[4],
      row[5],
      row[6],
      row[7],
      row[8],
      row[9],
      row[10],
      row[11] ?? null,
      record.unresolvedServiceTierTurnId ?? null,
      record.cacheCreation1hTokens ?? 0,
      record.modelCalls ?? 1,
      record.callKind ?? null,
      record.diagnostics ?? null,
    ];
  };

const isUsageCallKind = Schema.is(UsageCallKind);
const decodeDiagnostics = Schema.decodeUnknownOption(UsageContextDiagnostics);

// Better T3 v11 wrote attribution before upstream added per-call pricing columns.
const isLegacyRow = (row: readonly unknown[], version: number) => version === 11 && row.length > 13;

export const withoutBetterT3Columns = (row: unknown, version: number): unknown =>
  Array.isArray(row) && isLegacyRow(row, version) ? row.slice(0, 13) : row;

/** Null rejects a corrupt row, undefined means it has no attribution. */
export function decodeBetterT3Columns(
  row: unknown,
  version: number,
): Pick<BetterT3UsageFields, "callKind" | "diagnostics"> | null | undefined {
  if (!Array.isArray(row)) return undefined;
  const start = isLegacyRow(row, version) ? 13 : version >= 19 ? 15 : undefined;
  if (start === undefined) return undefined;
  const callKind = row[start] ?? undefined;
  const saved = row[start + 1] ?? undefined;
  if (callKind === undefined && saved === undefined) return undefined;
  const diagnostics =
    saved === undefined ? undefined : Option.getOrUndefined(decodeDiagnostics(saved));
  if (saved !== undefined && diagnostics === undefined) return null;
  if (callKind === undefined) return diagnostics === undefined ? undefined : { diagnostics };
  if (!isUsageCallKind(callKind)) return null;
  return { callKind, ...(diagnostics === undefined ? {} : { diagnostics }) };
}
