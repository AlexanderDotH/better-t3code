import type {
  ProviderConsumeResetCreditInput,
  ServerProvider,
  ServerProviderResetCredits,
  ServerProviderUsageWindow,
} from "@t3tools/contracts";
import { mFallback, msg, type M, type Msg } from "gt-i18n";

import type { LimitPresentations, ResetCreditChoice } from "../usageLimits.ts";
import { type BetterT3ResetCreditChoiceFields, resetMillis } from "./usageLimits.ts";

const USAGE_WINDOW_NAME_COPY: ReadonlyMap<string, string | Msg> = new Map<string, string | Msg>([
  ["Session", msg({ context: "usage limit window" })`Session`],
  ["5-hour", msg({ context: "usage limit window" })`5-hour`],
  ["Weekly", msg({ context: "usage limit window" })`Weekly`],
  ["Monthly", msg({ context: "usage limit window" })`Monthly`],
]);

/** Providers name windows in English ("Weekly · Sonnet"); the standard names get the app language. */
export function usageWindowDisplayLabel(label: string, resolve: M = mFallback): string {
  if (label.startsWith("Go · ")) {
    const name = label.slice("Go · ".length);
    const copy = USAGE_WINDOW_NAME_COPY.get(name === "Session" ? "5-hour" : name);
    return copy === undefined ? label : `Go · ${resolve(copy)}`;
  }
  const separator = label.indexOf(" · ");
  const name = separator > 0 ? label.slice(0, separator) : label;
  const copy = USAGE_WINDOW_NAME_COPY.get(name);
  if (copy === undefined) return label;
  return separator > 0 ? `${resolve(copy)}${label.slice(separator)}` : resolve(copy);
}

/** OpenCode reports a workspace without Go limits, but no message a reader could use. */
export function betterT3DescribedLimits(
  presentations: LimitPresentations,
  resolve: M,
): LimitPresentations {
  const describe = (provider: ServerProvider): ServerProvider => {
    const limits = provider.usageLimits;
    if (
      provider.driver !== "opencode" ||
      limits?.unavailable?.reason !== "unsupported" ||
      limits.unavailable.message !== undefined
    ) {
      return provider;
    }
    const message = resolve(
      msg("OpenCode did not report Go subscription limits for this workspace."),
    );
    return {
      ...provider,
      usageLimits: { ...limits, unavailable: { ...limits.unavailable, message } },
    };
  };
  return new Map(
    [...presentations].map(([environmentId, presentation]) => [
      environmentId,
      {
        ...presentation,
        serverConfig: presentation.serverConfig && {
          ...presentation.serverConfig,
          providers: presentation.serverConfig.providers.map(describe),
        },
      },
    ]),
  );
}

export const betterT3ResetChoiceDetails = (
  label: string,
  bankedCount: number,
  expires: string | null,
  resolve: M,
): BetterT3ResetCreditChoiceFields => ({
  label,
  detail: expires ? resolve(msg`Expires in ${{ expires }}`) : null,
  bankedCount,
});

/** Banked resets that this account cannot use yet; they are shown, but redeem nothing. */
export function betterT3LockedResetChoices(
  credits: ServerProviderResetCredits,
  input: ProviderConsumeResetCreditInput,
  resolve: M,
): ReadonlyArray<ResetCreditChoice> {
  if (!("instanceId" in input)) return [];
  return (credits.lockedOptions ?? []).map((option) => ({
    key: `locked:${option.creditId}`,
    summary: resolve(
      msg`${{ label: option.label }} · ${{ count: option.availableCount }} not usable yet`,
    ),
    label: option.label,
    detail: resolve(msg("Not usable yet")),
    bankedCount: option.availableCount,
    actionLabel: "",
    confirmDescription: "",
    availableCount: 0,
    input,
  }));
}

export const betterT3ResetCountdown =
  (formatDuration: (ms: number) => string) =>
  (window: ServerProviderUsageWindow, now: number): string | null => {
    const resetsAt = resetMillis(window);
    return resetsAt === null ? null : formatDuration(resetsAt - now);
  };
