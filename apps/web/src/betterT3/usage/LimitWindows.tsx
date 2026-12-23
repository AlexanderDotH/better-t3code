import { normalizeProviderAccentColor } from "@t3tools/client-runtime/state/provider-instance-display";
import type { ServerProvider, ServerProviderUsageWindow } from "@t3tools/contracts";
import {
  paceOf,
  paceRemainingPercent,
  remainingPercent,
  remainingPercentLabel,
} from "@t3tools/shared/usageLimits";
import { formatResetsIn, usageWindowDisplayLabel } from "@t3tools/shared/usageLimitsCopy";
import { useGT, useMessages } from "gt-react";
import { Fragment } from "react";

import { SharedTooltipTrigger } from "../../components/ui/shared-tooltip";
import { PaceIcon, barColor } from "../../components/usage/UsageLimits";
import {
  UsagePaceBar,
  UsagePaceTooltip,
  UsageWindowDetails,
} from "../../components/usage/UsagePaceDetails";
import { useClientSettings, usePrimarySettings } from "../../hooks/useSettings";
import { cn } from "../../lib/utils";
import { formatUpcomingTimestamp } from "../../timestampFormat";

function WindowBar({
  color,
  window,
  now,
  className,
}: {
  readonly color: string;
  readonly window: ServerProviderUsageWindow;
  readonly now: number;
  readonly className?: string | undefined;
}) {
  const timestampFormat = usePrimarySettings((settings) => settings.timestampFormat);
  const gt = useGT();
  const m = useMessages();
  const remaining = remainingPercent(window);
  const timeLeft = paceRemainingPercent(window, now);
  const resetsIn = formatResetsIn(window, now, m);
  const resetsAt = window.resetsAt
    ? formatUpcomingTimestamp(window.resetsAt, timestampFormat, now, undefined, m)
    : null;
  const label = usageWindowDisplayLabel(window.label, m);
  const summary =
    timeLeft === null
      ? resetsIn
        ? gt`${{ label }}: ${{ remaining: remainingPercentLabel(window) }}% left, ${{ resetsIn }}`
        : gt`${{ label }}: ${{ remaining: remainingPercentLabel(window) }}% left`
      : resetsIn
        ? gt`${{ label }}: ${{ remaining: remainingPercentLabel(window) }}% left, ${{ timeLeft }}% of the window left, ${{ resetsIn }}`
        : gt`${{ label }}: ${{ remaining: remainingPercentLabel(window) }}% left, ${{ timeLeft }}% of the window left`;

  return (
    <SharedTooltipTrigger
      render={
        <div
          role="img"
          aria-label={summary}
          tabIndex={0}
          className={cn(
            "relative h-6 cursor-default rounded-full outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
            className,
          )}
        />
      }
      label={
        <>
          <div className="flex flex-col gap-0.5">
            <span className="text-foreground">
              {timeLeft !== null
                ? gt`${{ remaining: remainingPercentLabel(window) }}% left · ${{ timeLeft }}% of the window left`
                : gt`${{ remaining: remainingPercentLabel(window) }}% left`}
            </span>
            {resetsAt ? (
              <span className="text-muted-foreground">
                {resetsIn
                  ? gt`Resets ${{ resetsAt }} · ${{ resetsIn }}`
                  : gt`Resets ${{ resetsAt }}`}
              </span>
            ) : null}
          </div>
          <UsagePaceTooltip window={window} now={now} />
        </>
      }
    >
      <div className="usage-window-track bg-muted">
        <UsagePaceBar
          window={window}
          now={now}
          baseColor={color}
          fallback={
            remaining > 0 ? (
              <div
                className="usage-window-fill"
                style={{ width: `${remaining}%`, backgroundColor: color }}
              />
            ) : null
          }
        />
      </div>
    </SharedTooltipTrigger>
  );
}

export function BetterT3LimitWindows({
  driver,
  accentColor,
  windows,
  now,
  stacked = false,
  separateWindows = false,
}: {
  readonly driver: ServerProvider["driver"];
  readonly accentColor?: string | undefined;
  readonly windows: ReadonlyArray<ServerProviderUsageWindow>;
  readonly now: number;
  /** Keep each window stacked even when there is room for a horizontal layout. */
  readonly stacked?: boolean;
  readonly separateWindows?: boolean;
}) {
  const color = normalizeProviderAccentColor(accentColor) ?? barColor(driver);
  const gt = useGT();
  const m = useMessages();
  const pacingEnabled = useClientSettings((settings) => settings.usagePacingEnabled);
  return (
    <div className="@container/limit-windows min-w-0">
      <div
        className={cn(
          "grid grid-cols-1",
          separateWindows ? "gap-y-1" : "gap-y-2",
          !stacked &&
            "@min-[28rem]/limit-windows:grid-cols-[minmax(0,9rem)_minmax(0,1fr)_auto] @min-[28rem]/limit-windows:gap-x-3 @min-[28rem]/limit-windows:gap-y-0.5",
        )}
      >
        {windows.map((window, index) => {
          const pace = paceOf(window, now);
          const resetsIn = formatResetsIn(window, now, m);
          return (
            <Fragment key={window.id}>
              {separateWindows && index > 0 ? (
                <div aria-hidden className="col-span-full my-1 h-px bg-foreground/45" />
              ) : null}
              <div
                className={cn(
                  "flex min-w-0 flex-col",
                  !stacked && "@min-[28rem]/limit-windows:contents",
                )}
              >
                <span className="flex min-w-0 items-baseline gap-2 text-xs">
                  <span
                    className={cn(
                      "min-w-0 wrap-anywhere text-muted-foreground",
                      !stacked && "@min-[28rem]/limit-windows:truncate",
                    )}
                  >
                    {usageWindowDisplayLabel(window.label, m)}
                  </span>
                  <span className="ms-auto shrink-0 font-medium whitespace-nowrap text-foreground tabular-nums">
                    {gt`${{ remaining: remainingPercentLabel(window) }}% left`}
                  </span>
                </span>
                <WindowBar
                  color={color}
                  window={window}
                  now={now}
                  className={cn("h-5", !stacked && "@min-[28rem]/limit-windows:h-6")}
                />
                <span className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground tabular-nums">
                  {pacingEnabled ? (
                    <UsageWindowDetails window={window} now={now} split />
                  ) : (
                    <>
                      <span>{resetsIn ?? ""}</span>
                      {pace ? (
                        <span className="ms-auto">
                          <PaceIcon pace={pace} />
                        </span>
                      ) : null}
                    </>
                  )}
                </span>
              </div>
            </Fragment>
          );
        })}
      </div>
    </div>
  );
}
