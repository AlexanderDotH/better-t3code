import type { EnvironmentId, UsageLimitsReport } from "@t3tools/contracts";
import type { TimestampFormat } from "@t3tools/contracts/settings";
import { msg, plural, part } from "gt-react";
import { GaugeIcon } from "lucide-react";

import { m, type MessageResolver } from "../../i18n/messages";
import { formatUpcomingTimestamp } from "../../timestampFormat";
import { Button } from "../ui/button";
import { AccountSummary } from "../usage/AccountSummary";
import { UsageLimitsAccounts } from "../usage/UsageLimitsAccounts";
import { UsageResetMenu } from "../usage/ResetManagementDialog";
import { ComposerBanner } from "./ComposerBanner";
import type { ComposerBannerStackItem } from "./ComposerBannerStack";

export function usageLimitsBannerItem(
  id: string,
  report: UsageLimitsReport,
  environmentId: EnvironmentId,
  onDismiss: () => void,
  resolve: MessageResolver = m,
): ComposerBannerStackItem {
  const [first] = report.accounts;
  const single = report.accounts.length === 1 && first ? first : null;
  const summary = single ? (
    <span className="max-w-full min-w-0 truncate align-middle">
      <AccountSummary account={single} />
    </span>
  ) : (
    resolve(
      msg`${plural(
        { count: report.accounts.length },
        {
          one: part`${{ count: report.accounts.length }} account`,
          other: part`${{ count: report.accounts.length }} accounts`,
        },
      )}`,
    )
  );
  return {
    id,
    variant: "info",
    icon: <GaugeIcon />,
    title: resolve(msg("Usage limits")),
    description: summary,
    dismissLabel: resolve(msg("Dismiss usage limits")),
    onDismiss,
    actions: <UsageResetMenu report={report} environmentId={environmentId} />,
    children: <UsageLimitsBannerBody report={report} />,
  };
}

export function modelFallbackBannerItem(
  {
    fallbackModelName,
    defaultProviderName,
    defaultModelName,
    resetsAt,
    timestampFormat,
    onUseDefault,
    onDismiss,
  }: {
    readonly fallbackModelName: string;
    readonly defaultProviderName: string;
    readonly defaultModelName: string;
    readonly resetsAt: string | null;
    readonly timestampFormat: TimestampFormat;
    readonly onUseDefault: () => void;
    readonly onDismiss: () => void;
  },
  resolve: MessageResolver = m,
): ComposerBannerStackItem {
  return {
    id: "fallback-model",
    variant: "info",
    icon: <GaugeIcon />,
    title: resolve(msg`Using ${{ model: fallbackModelName }}`),
    description: resetsAt
      ? resolve(
          msg`${{ provider: defaultProviderName }} is out of usage · resets ${{
            time: formatUpcomingTimestamp(
              resetsAt,
              timestampFormat,
              Date.now(),
              undefined,
              resolve,
            ),
          }}`,
        )
      : resolve(msg`${{ provider: defaultProviderName }} is out of usage`),
    actions: (
      <Button size="xs" variant="ghost" onClick={onUseDefault}>
        {resolve(msg`Use ${{ model: defaultModelName }}`)}
      </Button>
    ),
    dismissLabel: resolve(msg("Dismiss fallback model notice")),
    onDismiss,
  };
}

function UsageLimitsBannerBody({ report }: { readonly report: UsageLimitsReport }) {
  return (
    <ComposerBanner.Scroll>
      <ComposerBanner.Body className="flex flex-col gap-2 pt-1 pe-2 pb-1.5 ps-2 sm:ps-2">
        <UsageLimitsAccounts report={report} />
      </ComposerBanner.Body>
    </ComposerBanner.Scroll>
  );
}
