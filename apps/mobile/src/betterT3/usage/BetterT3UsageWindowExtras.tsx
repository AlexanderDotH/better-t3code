import type { ServerProviderUsageWindow } from "@t3tools/contracts";
import { mobileRemainingLabel } from "@t3tools/shared/mobileUsage";
import type { LimitPoolWindow } from "@t3tools/shared/usageLimits";

import { UsagePaceDetails } from "../../features/usage/UsagePaceDetails";
import { useFormattingLocale } from "../../i18n/formattingLocale";

/** The fork's block below a usage window: daily budget, pace and history. */
export function BetterT3UsageWindowExtras(props: {
  readonly window: ServerProviderUsageWindow;
  readonly now: number;
  readonly accountLabel?: string | undefined;
  readonly compact?: boolean;
}) {
  return <UsagePaceDetails {...props} />;
}

/** The one place that words how much of a window or pool is left. */
export function useBetterT3UsageRemainingLabel() {
  const locale = useFormattingLocale();
  return (window: ServerProviderUsageWindow | LimitPoolWindow) =>
    mobileRemainingLabel(window, locale);
}
