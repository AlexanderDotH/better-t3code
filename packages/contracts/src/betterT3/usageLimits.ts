import * as Schema from "effect/Schema";
import { IsoDateTime, TrimmedNonEmptyString } from "../baseSchemas.ts";

export const MAX_USAGE_PACE_SAMPLES = 512;

/**
 * Reset credits a provider banks on the account. Codex grants these when it
 * has rate-limited the user unfairly; redeeming one clears the current
 * windows. Only present when the provider reports them at all.
 */
export const ServerProviderResetCredit = Schema.Struct({
  id: TrimmedNonEmptyString,
  status: Schema.Literals(["available", "redeeming", "redeemed", "expired", "unknown"]),
  resetType: TrimmedNonEmptyString,
  title: Schema.optional(TrimmedNonEmptyString),
  description: Schema.optional(TrimmedNonEmptyString),
  grantedAt: Schema.optional(IsoDateTime),
  expiresAt: Schema.optional(IsoDateTime),
  redeemedAt: Schema.optional(IsoDateTime),
});
export type ServerProviderResetCredit = typeof ServerProviderResetCredit.Type;

export const ServerProviderAccountCredits = Schema.Struct({
  hasCredits: Schema.Boolean,
  unlimited: Schema.Boolean,
  balance: Schema.optional(TrimmedNonEmptyString),
});
export type ServerProviderAccountCredits = typeof ServerProviderAccountCredits.Type;

export const BetterT3UsageWindowFields = {
  /**
   * `usedPercent` plus the part a provider's whole number leaves out, estimated from the tokens
   * used since that number last changed. Display only: limits and budgets act on `usedPercent`.
   */
  estimatedUsedPercent: Schema.optional(
    Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 100 })),
  ),
  usageHistorySource: Schema.optional(Schema.Literals(["codex", "observed"])),
  usageHistory: Schema.optional(
    Schema.Array(
      Schema.Struct({
        at: IsoDateTime,
        usedPercent: Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 100 })),
        hasUsage: Schema.optional(Schema.Boolean),
      }),
    ).check(Schema.isMaxLength(MAX_USAGE_PACE_SAMPLES)),
  ),
};
