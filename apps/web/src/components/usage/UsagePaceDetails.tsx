import type { ServerProviderUsageWindow } from "@t3tools/contracts";
import {
  type DailyUsagePaceStatus,
  type LimitPace,
  dailyUsagePace,
  resetCountdown,
  formatUsageResetAt,
  paceOf,
  usagePaceBarSegments,
} from "@t3tools/shared/usageLimits";
import { formatDuration, formatResetsIn } from "@t3tools/shared/usageLimitsCopy";
import { msg, useGT, useMessages } from "gt-react";
import { Clock3Icon } from "lucide-react";
import { useId, type ReactNode } from "react";

import { useClientSettings } from "../../hooks/useSettings";
import { useInterfaceTranslator } from "../../hooks/useInterfaceTranslator";
import { useFormattingLocale } from "../../i18n/I18nProvider";
import { useInterfaceLocaleRuntime } from "../../interfaceLanguageRuntime";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";

const DAILY_PACE_LABELS: Record<DailyUsagePaceStatus, string> = {
  unknown: msg("Pace unavailable"),
  waiting: msg("Waiting for first usage"),
  estimating: msg("Measuring pace"),
  good: msg("Good pace"),
  fast: msg("Spending too fast today"),
  exceeded: msg("Daily allowance exceeded"),
};

const PACE_BAR_DESCRIPTION = msg(
  "The filled bar shows the quota left. Its colored end is available today; the gray part is catch-up from earlier days. The rest is reserved for later days. A hatched red section beyond the quota boundary is already spent, not available. The boundary remains visible when today's allowance reaches zero.",
);

const PACE_LABELS: Record<LimitPace, string> = {
  ahead: msg("Ahead of pace"),
  on: msg("On pace"),
  under: msg("Under pace"),
};

export function UsagePaceLabel({ pace }: { readonly pace: LimitPace | null }) {
  const m = useMessages();
  if (pace === null) return null;
  return (
    <span
      className={
        pace === "under"
          ? "text-success-foreground"
          : pace === "ahead"
            ? "text-warning-foreground"
            : "text-muted-foreground"
      }
    >
      {m(PACE_LABELS[pace])}
    </span>
  );
}

export function UsageWindowDetails({
  window,
  now,
  focusable = true,
  resetTooltip = true,
  split = false,
}: {
  readonly window: ServerProviderUsageWindow;
  readonly now: number;
  readonly focusable?: boolean;
  /** Disable inside a button or link with its own popup describing the reset. */
  readonly resetTooltip?: boolean;
  readonly split?: boolean;
}) {
  const tooltipId = useId();
  const pacingEnabled = useClientSettings((settings) => settings.usagePacingEnabled);
  const { locale: legacyLocale } = useInterfaceLocaleRuntime();
  const locale = useFormattingLocale() ?? legacyLocale;
  const m = useMessages();
  const pace = pacingEnabled ? paceOf(window, now) : null;
  const countdownState = resetCountdown(window, now);
  const countdown =
    countdownState?.kind === "in"
      ? formatDuration(countdownState.ms, m)
      : formatResetsIn(window, now, m);
  const resetsAt = formatUsageResetAt(window, locale);
  const reset =
    countdown && resetsAt ? (
      resetTooltip ? (
        <Tooltip>
          <TooltipTrigger
            aria-describedby={tooltipId}
            render={
              <time
                dateTime={window.resetsAt}
                tabIndex={focusable ? 0 : undefined}
                className="inline-flex cursor-help items-center gap-1 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              />
            }
          >
            {countdown}
            <Clock3Icon className="size-3" aria-hidden />
          </TooltipTrigger>
          <TooltipPopup id={tooltipId} role="tooltip" side="top">
            {resetsAt}
          </TooltipPopup>
        </Tooltip>
      ) : (
        <time dateTime={window.resetsAt} className="inline-flex items-center gap-1">
          {countdown}
          <Clock3Icon className="size-3" aria-hidden />
        </time>
      )
    ) : null;
  if (split) {
    return (
      <span className="flex w-full flex-wrap items-center gap-x-2 whitespace-nowrap text-muted-foreground tabular-nums">
        {reset}
        {pace ? (
          <span className="ms-auto">
            <UsagePaceLabel pace={pace} />
          </span>
        ) : null}
      </span>
    );
  }
  return (
    <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-muted-foreground tabular-nums">
      <UsagePaceLabel pace={pace} />
      {pace && countdown ? <span aria-hidden>{" · "}</span> : null}
      {reset}
    </span>
  );
}

export function UsagePaceTooltip({
  window,
  now,
}: {
  readonly window: ServerProviderUsageWindow;
  readonly now: number;
}) {
  const settings = useClientSettings();
  const { number } = useInterfaceTranslator();
  const gt = useGT();
  const m = useMessages();
  const pace = settings.usagePacingEnabled
    ? dailyUsagePace(window, now, settings.usagePacingWorkdayHours)
    : null;
  if (pace?.todayUsedPercent == null) return null;
  const percent = (value: number) => number(value, { maximumFractionDigits: 1 });
  return (
    <div className="flex flex-col gap-1.5">
      <span>{m(DAILY_PACE_LABELS[pace.status])}</span>
      <span>
        {gt`${{ left: percent(pace.todayRemainingPercent) }}% left today · ${{ budget: percent(pace.dailyBudgetPercent) }}% budget today`}
      </span>
      {pace.catchUpRemainingPercent > 0 ? (
        <span>{gt`${{ catchUp: percent(pace.catchUpRemainingPercent) }}% catch-up left`}</span>
      ) : null}
      {pace.todayOverdrawPercent !== null && pace.todayOverdrawPercent > 0 ? (
        <span>{gt`${{ overdrawn: percent(pace.todayOverdrawPercent) }}% overdrawn today`}</span>
      ) : null}
      <span>{m(PACE_BAR_DESCRIPTION)}</span>
    </div>
  );
}

export function UsagePaceBar({
  window,
  now,
  baseColor = "var(--foreground)",
  shape = "pill",
  fallback = null,
}: {
  readonly window: ServerProviderUsageWindow;
  readonly now: number;
  readonly baseColor?: string;
  readonly shape?: "pill" | "segment";
  /** The plain bar, shown without pace data. Beneath this bar its color would show at the edges. */
  readonly fallback?: ReactNode;
}) {
  const settings = useClientSettings();
  const { number } = useInterfaceTranslator();
  const gt = useGT();
  const m = useMessages();
  const pace = settings.usagePacingEnabled
    ? dailyUsagePace(window, now, settings.usagePacingWorkdayHours)
    : null;
  if (pace?.todayUsedPercent == null) return fallback;
  const percent = (value: number) => number(value, { maximumFractionDigits: 1 });
  const valueText = [
    gt`${{ left: percent(pace.todayRemainingPercent) }}% left today.`,
    pace.catchUpRemainingPercent > 0
      ? gt`${{ catchUp: percent(pace.catchUpRemainingPercent) }}% catch-up left.`
      : null,
    pace.todayOverdrawPercent !== null && pace.todayOverdrawPercent > 0
      ? gt`${{ overdrawn: percent(pace.todayOverdrawPercent) }}% overdrawn today; already spent from the quota.`
      : null,
    m(DAILY_PACE_LABELS[pace.status]),
  ]
    .filter((part) => part !== null)
    .join(" ");
  const segments = usagePaceBarSegments(window, pace);
  const scale = segments.widthPercent > 0 ? 100 / segments.widthPercent : 0;
  const adjacentPercent =
    segments.regularPercent + segments.catchUpPercent + segments.overdrawPercent;
  const color =
    pace.status === "exceeded"
      ? "bg-destructive"
      : pace.status === "fast"
        ? "bg-warning"
        : pace.status === "good"
          ? "bg-success"
          : "bg-muted-foreground";
  const rounding = shape === "segment" ? "rounded-r-md" : "rounded-r-full";
  return (
    <div
      role="meter"
      aria-label={
        pace.todayBalancePercent < 0
          ? gt`Today's allowance overdrawn`
          : pace.catchUpPercent > 0
            ? gt`Today's allowance remaining, including catch-up`
            : gt`Today's allowance remaining`
      }
      aria-valuemin={-100}
      aria-valuemax={100}
      aria-valuenow={pace.todayBalancePercent}
      aria-valuetext={valueText}
      className={`usage-pace-bar ${shape === "segment" ? "rounded-md" : "rounded-full"}`}
      style={{
        right: `${100 - segments.widthPercent}%`,
        width: `${segments.widthPercent}%`,
      }}
    >
      <div aria-hidden className="absolute inset-0 flex overflow-hidden rounded-[inherit]">
        {segments.reservedPercent > 0 ? (
          <div
            className="min-w-0"
            style={{ flex: segments.reservedPercent, backgroundColor: baseColor }}
          />
        ) : null}
        {segments.regularPercent > 0 ? (
          <div className={`min-w-0 ${color}`} style={{ flex: segments.regularPercent }} />
        ) : null}
        {segments.catchUpPercent > 0 ? (
          <div className="usage-pace-catch-up min-w-0" style={{ flex: segments.catchUpPercent }} />
        ) : null}
        {segments.overdrawPercent > 0 ? (
          <div
            className={`usage-pace-overdraw min-w-0 ${color}`}
            style={{ flex: segments.overdrawPercent }}
          />
        ) : null}
        {/* A cap takes at most half of the part it rounds into, so a thin part still shows. */}
        {segments.reservedPercent > 0 && adjacentPercent > 0 ? (
          <div
            className={`usage-pace-cap ${rounding}`}
            style={{
              left: `${segments.reservedPercent * scale}%`,
              width: `${Math.min(segments.reservedPercent, adjacentPercent / 2) * scale}%`,
              backgroundColor: baseColor,
            }}
          />
        ) : null}
        {segments.regularPercent > 0 && segments.catchUpPercent > 0 ? (
          <div
            className={`usage-pace-cap ${rounding} ${color}`}
            style={{
              left: `${(segments.reservedPercent + segments.regularPercent) * scale}%`,
              width: `${Math.min(segments.regularPercent, segments.catchUpPercent / 2) * scale}%`,
            }}
          />
        ) : null}
      </div>
    </div>
  );
}
