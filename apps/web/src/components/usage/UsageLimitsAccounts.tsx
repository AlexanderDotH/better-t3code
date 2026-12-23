import type { UsageLimitsReport } from "@t3tools/contracts";
import { limitsNotice } from "@t3tools/shared/usageLimitsCopy";
import { T, useMessages } from "gt-react";

import { cn } from "../../lib/utils";
import { ensureLocalApi } from "../../localApi";
import { Button } from "../ui/button";
import { AccountSummary } from "./AccountSummary";
import { BetterT3LimitWindows as LimitWindows } from "../../betterT3/usage/LimitWindows";

/** Each account's limits, or the notice that replaces them, then the report's own notices. */
export function UsageLimitsAccounts({
  report,
  stacked = false,
}: {
  readonly report: UsageLimitsReport;
  /** For a narrow column whose heading names no account: names each one and stacks its windows. */
  readonly stacked?: boolean;
}) {
  const messages = useMessages();
  const now = Date.parse(report.createdAt);
  return (
    <>
      {report.accounts.map((account) => {
        const notice = limitsNotice(account.limits, messages);
        const externalUsage = account.limits.externalUsage;
        return (
          <div key={account.id} className="flex min-w-0 flex-col gap-1">
            {stacked || report.accounts.length > 1 ? (
              <span
                className={cn(
                  "truncate text-xs",
                  stacked ? "font-medium text-foreground/80" : "text-muted-foreground",
                  stacked && !notice && "mb-1",
                )}
              >
                <AccountSummary account={account} />
              </span>
            ) : null}
            {notice ? (
              <span className="text-xs text-muted-foreground">{notice}</span>
            ) : (
              <LimitWindows
                separateWindows
                stacked={stacked}
                driver={account.driver}
                accentColor={account.accentColor}
                windows={account.limits.windows}
                now={now}
              />
            )}
            {externalUsage ? (
              <Button
                size="sm"
                variant="link"
                // The link's own padding would indent it past the column's text.
                className={stacked ? "-ms-2.5 self-start" : "self-start"}
                onClick={() => void ensureLocalApi().shell.openExternal(externalUsage.url)}
              >
                <T>Manage usage</T>
              </Button>
            ) : null}
          </div>
        );
      })}
      {report.notices.map((notice) => (
        <span key={notice} className="text-xs text-muted-foreground">
          {notice}
        </span>
      ))}
    </>
  );
}
