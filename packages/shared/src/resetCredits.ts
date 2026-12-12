import * as DateTime from "effect/DateTime";
import type {
  ServerConfig,
  ServerProviderAccountCredits,
  ServerProviderUsageLimits,
  UsageLimitsReport,
} from "@t3tools/contracts";
import { mFallback, msg } from "gt-i18n";
import type { M } from "gt-i18n";
import {
  collectProviderUsageLimits,
  type LimitAccount,
  type ResetCreditChoice,
} from "./usageLimits.ts";
import { resetCreditChoices } from "./usageLimitsCopy.ts";

const MINUTE_MS = 60_000;
const EXPIRING_SOON_MS = 24 * 60 * MINUTE_MS;
const NATURAL_RESET_SOON_MS = 15 * MINUTE_MS;
const USAGE_PRESSURE_START = 50;
const EXPIRY_SCORE_BONUS = 10;
const WAIT_FOR_RESET_SCORE_CAP = 25;

const STAGE_FROM = { moderate: 40, high: 75 };

export type ResetStage = "low" | "moderate" | "high";

/** @public */
export const RESET_STAGE_LABEL: Record<ResetStage, string> = {
  low: msg("Keep your reset"),
  moderate: msg("Consider a reset"),
  high: msg("Good time to reset"),
};

/** How strongly the live windows speak for a reset that clears them all; null without enough data. */
export function resetRecommendation(
  limits: ServerProviderUsageLimits,
  now: number,
): { readonly score: number; readonly stage: ResetStage } | null {
  const credits = limits.resetCredits;
  if (!credits || credits.availableCount === 0 || limits.unavailable) return null;
  // Claude's resets each clear only some windows, so one verdict would fit none of them.
  if (credits.options || credits.lockedOptions) return null;
  const windows = limits.windows.filter(
    (window) =>
      Number.isFinite(window.usedPercent) &&
      (!window.resetsAt || Date.parse(window.resetsAt) > now),
  );
  if (!windows.length) return null;
  const expiryWait = credits.nextExpiresAt ? Date.parse(credits.nextExpiresAt) - now : Infinity;
  if (expiryWait <= 0) return null;
  const expiringSoon = expiryWait <= EXPIRING_SOON_MS;
  const score = Math.round(
    Math.max(
      ...windows.map((window) => {
        const resetWait = window.resetsAt ? Date.parse(window.resetsAt) - now : Infinity;
        const pressure = Math.max(0, (window.usedPercent - USAGE_PRESSURE_START) * 2);
        if (resetWait <= NATURAL_RESET_SOON_MS) return Math.min(WAIT_FOR_RESET_SCORE_CAP, pressure);
        const expiryBonus =
          expiringSoon && window.usedPercent > WAIT_FOR_RESET_SCORE_CAP ? EXPIRY_SCORE_BONUS : 0;
        return Math.min(100, pressure + expiryBonus);
      }),
    ),
  );
  return {
    score,
    stage: score >= STAGE_FROM.high ? "high" : score >= STAGE_FROM.moderate ? "moderate" : "low",
  };
}

/** The account's extra-usage balance, or null when there is none to show. */
export function accountCreditBalance(
  credits: ServerProviderAccountCredits | undefined,
  resolve: M = mFallback,
): string | null {
  if (!credits) return null;
  if (credits.unlimited) return resolve(msg({ context: "credit balance" })`Unlimited`);
  if (credits.balance !== undefined) {
    const amount = Number(credits.balance);
    if (!Number.isFinite(amount)) return credits.balance;
    return amount === 0
      ? null
      : new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(amount);
  }
  return credits.hasCredits ? resolve(msg({ context: "credit balance" })`Available`) : null;
}

/** The account's banked resets as the reset dialogs list them. */
export function bankedResetChoices(
  account: UsageLimitsReport["accounts"][number],
  now: number,
  resolve: M = mFallback,
): ReadonlyArray<ResetCreditChoice> {
  const credits = account.limits.resetCredits;
  const input =
    account.resetCreditInput ?? (account.instanceId ? { instanceId: account.instanceId } : null);
  if (!credits || !input) return [];
  const title = availableResetCredits(account.limits, now)[0]?.title;
  return resetCreditChoices(credits, input, now, false, resolve)
    .filter((choice) => choice.bankedCount > 0)
    .map((choice) => (choice.key === "next" && title ? { ...choice, label: title } : choice));
}

/** Claude's resets are behind its sign-in, which the server reads only with usage access. */
export function resetsNeedUsageAccess(
  account: UsageLimitsReport["accounts"][number],
  config: Pick<ServerConfig, "settings"> | null | undefined,
): boolean {
  return (
    account.driver === "claudeAgent" &&
    account.instanceId !== undefined &&
    account.limits.resetCredits === undefined &&
    config != null &&
    config.settings.providerInstances[account.instanceId]?.usageAccess !== "allowed"
  );
}

export function availableResetCredits(limits: ServerProviderUsageLimits, now: number) {
  return (limits.resetCredits?.credits ?? [])
    .filter(
      (credit) =>
        credit.status === "available" && (!credit.expiresAt || Date.parse(credit.expiresAt) > now),
    )
    .sort(
      (a, b) =>
        (a.expiresAt ? Date.parse(a.expiresAt) : Infinity) -
        (b.expiresAt ? Date.parse(b.expiresAt) : Infinity),
    );
}

export function redeemedResetCredits(limits: ServerProviderUsageLimits) {
  return (limits.resetCredits?.credits ?? [])
    .filter((credit) => credit.status === "redeemed")
    .sort(
      (a, b) =>
        (b.redeemedAt ? Date.parse(b.redeemedAt) : 0) -
        (a.redeemedAt ? Date.parse(a.redeemedAt) : 0),
    );
}

export function liveResetAccounts(
  report: UsageLimitsReport,
  config: Pick<ServerConfig, "providers" | "usageLimitSources"> | null | undefined,
  now: number,
): UsageLimitsReport["accounts"] {
  if (!config) return report.accounts;
  const driver = report.accounts[0]?.driver;
  const provider = config.providers.find((entry) => entry.driver === driver);
  if (!provider) return report.accounts;
  return (
    collectProviderUsageLimits(
      provider.instanceId,
      config.providers,
      config.usageLimitSources ?? [],
      now,
    )?.accounts ?? report.accounts
  );
}

export function resetManagementReport(account: LimitAccount, now: number): UsageLimitsReport {
  const input = account.redeem?.input;
  return {
    createdAt: DateTime.formatIso(DateTime.makeUnsafe(now)),
    notices: [],
    accounts: [
      {
        id: input
          ? "instanceId" in input
            ? input.instanceId
            : `${input.sourceId}:${input.accountId}`
          : account.key,
        driver: account.driver,
        label: account.displayName ?? account.sourceLabel ?? String(account.driver),
        ...(account.email ? { email: account.email } : {}),
        ...(account.plan ? { plan: account.plan } : {}),
        ...(account.displayName ? { displayName: account.displayName } : {}),
        ...(input ? { resetCreditInput: input } : {}),
        ...(input && "instanceId" in input ? { instanceId: input.instanceId } : {}),
        limits: account.limits,
      },
    ],
  };
}
