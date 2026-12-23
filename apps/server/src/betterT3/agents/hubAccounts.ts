import type {
  ServerProviderResetCredit,
  ServerProviderUsageLimits,
  UsageLimitSourceAccount,
  UsageLimitSourceId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import * as UsagePaceHistory from "../../provider/UsagePaceHistory.ts";

const OptionalText = Schema.optional(Schema.NullOr(Schema.String));

export const betterT3CreditFields = {
  expires_at: OptionalText,
  granted_at: OptionalText,
  redeemed_at: OptionalText,
  title: OptionalText,
  description: OptionalText,
};

const HubCredit = Schema.Struct({
  id: Schema.String,
  status: Schema.String,
  reset_type: Schema.String,
  ...betterT3CreditFields,
});
type HubCredit = typeof HubCredit.Type;

export const betterT3CodexUsageFields = {
  credits: Schema.optional(
    Schema.NullOr(
      Schema.Struct({
        has_credits: Schema.Boolean,
        unlimited: Schema.Boolean,
        balance: Schema.optional(Schema.NullOr(Schema.Union([Schema.String, Schema.Number]))),
      }),
    ),
  ),
};
const CodexUsageCredits = Schema.Struct(betterT3CodexUsageFields);

function resetCreditDetails(credit: HubCredit): ServerProviderResetCredit {
  const timestamp = (value: string | null | undefined) =>
    value && Number.isFinite(Date.parse(value))
      ? DateTime.formatIso(DateTime.makeUnsafe(value))
      : undefined;
  const status =
    credit.status === "available" ||
    credit.status === "redeeming" ||
    credit.status === "redeemed" ||
    credit.status === "expired"
      ? credit.status
      : "unknown";
  const grantedAt = timestamp(credit.granted_at);
  const expiresAt = timestamp(credit.expires_at);
  const redeemedAt = timestamp(credit.redeemed_at);
  return {
    id: credit.id,
    resetType: "codexRateLimits",
    status,
    ...(credit.title?.trim() ? { title: credit.title.trim() } : {}),
    ...(credit.description?.trim() ? { description: credit.description.trim() } : {}),
    ...(grantedAt ? { grantedAt } : {}),
    ...(expiresAt ? { expiresAt } : {}),
    ...(redeemedAt ? { redeemedAt } : {}),
  };
}

const expiryMillis = (credit: HubCredit) =>
  credit.expires_at ? Date.parse(credit.expires_at) : Infinity;

/** Counts what can be redeemed now and lists every credit, the redeemed and expired ones too. */
export function betterT3ResetCredits(
  credits: ReadonlyArray<HubCredit>,
  now: number,
): NonNullable<ServerProviderUsageLimits["resetCredits"]> {
  const codexCredits = credits.filter((credit) => credit.reset_type === "codex_rate_limits");
  const available = codexCredits
    .filter((credit) => credit.status === "available" && expiryMillis(credit) > now)
    .toSorted((left, right) => expiryMillis(left) - expiryMillis(right));
  const next = available[0];
  return {
    availableCount: available.length,
    credits: codexCredits.slice(0, 200).map(resetCreditDetails),
    ...(next
      ? {
          nextCreditId: next.id,
          ...(next.expires_at
            ? { nextExpiresAt: DateTime.formatIso(DateTime.makeUnsafe(next.expires_at)) }
            : {}),
        }
      : {}),
  };
}

export function betterT3AccountCredits({
  credits,
}: typeof CodexUsageCredits.Type): Pick<ServerProviderUsageLimits, "accountCredits"> {
  if (!credits) return {};
  const balance = credits.balance == null ? "" : String(credits.balance).trim();
  return {
    accountCredits: {
      hasCredits: credits.has_credits,
      unlimited: credits.unlimited,
      ...(balance === "" ? {} : { balance }),
    },
  };
}

/** Codex reports its own usage history; other accounts keep the history this server observed. */
export const makeBetterT3AccountPace = Effect.serviceOption(UsagePaceHistory.UsagePaceHistory).pipe(
  Effect.map(
    (history) =>
      (
        source: { readonly id: UsageLimitSourceId; readonly url: string },
        accounts: ReadonlyArray<UsageLimitSourceAccount>,
      ) =>
        Effect.forEach(accounts, (account) =>
          account.driver === "codex" || Option.isNone(history)
            ? Effect.succeed(account)
            : history.value
                .record({
                  key: JSON.stringify([
                    "source",
                    source.id,
                    source.url,
                    account.driver,
                    account.id,
                    account.email?.trim().toLowerCase(),
                    account.workspaceId,
                  ]),
                  limits: account.usageLimits,
                })
                .pipe(Effect.map((usageLimits) => ({ ...account, usageLimits }))),
        ),
  ),
);

export const betterT3AccountPaceLayer = UsagePaceHistory.layer;
