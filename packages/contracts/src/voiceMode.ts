import * as Schema from "effect/Schema";

import { IsoDateTime, TrimmedNonEmptyString } from "./baseSchemas.ts";
import { ProviderOptionSelection } from "./model.ts";
import { ProviderInstanceId } from "./providerInstance.ts";

export const VoiceModelQualitySource = Schema.Literals([
  "coding-agent-index",
  "intelligence-index",
  "predecessor",
  "none",
]);
export type VoiceModelQualitySource = typeof VoiceModelQualitySource.Type;

export const VoiceModelRankingEntry = Schema.Struct({
  providerInstanceId: ProviderInstanceId,
  providerName: Schema.String,
  model: TrimmedNonEmptyString,
  label: Schema.String,
  /** Share of the best model available to this user, 0..1. */
  quality: Schema.NullOr(Schema.Number),
  qualitySource: VoiceModelQualitySource,
  /** 1 is the fastest measured throughput. */
  speedRank: Schema.NullOr(Schema.Number),
  /** Percent of the provider's tightest limit for this model still left; absent when it reports none. */
  usageLeftPercent: Schema.optional(Schema.Number),
  /** The suggested reasoning level and, where allowed, the fast option. */
  options: Schema.Array(ProviderOptionSelection),
});
export type VoiceModelRankingEntry = typeof VoiceModelRankingEntry.Type;

export const VoiceModelRankingProvider = Schema.Struct({
  providerInstanceId: ProviderInstanceId,
  displayName: Schema.String,
  allowed: Schema.Boolean,
  defaultAllowed: Schema.Boolean,
});
export type VoiceModelRankingProvider = typeof VoiceModelRankingProvider.Type;

export const VoiceModelRanking = Schema.Struct({
  /** When the benchmark data was fetched; null when none is at hand. */
  fetchedAt: Schema.NullOr(IsoDateTime),
  classes: Schema.Struct({
    quick: Schema.Array(VoiceModelRankingEntry),
    standard: Schema.Array(VoiceModelRankingEntry),
    heavy: Schema.Array(VoiceModelRankingEntry),
  }),
  unranked: Schema.Array(VoiceModelRankingEntry),
  providers: Schema.Array(VoiceModelRankingProvider),
});
export type VoiceModelRanking = typeof VoiceModelRanking.Type;

export const VoiceModelRankingInput = Schema.Struct({
  refresh: Schema.optional(Schema.Boolean),
});
export type VoiceModelRankingInput = typeof VoiceModelRankingInput.Type;
