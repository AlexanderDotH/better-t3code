import {
  AuthProvidersManageScope,
  type EnvironmentId,
  type ProviderConsumeResetCreditOutcome,
  ServerProvider,
  ServerProviderUsageWindow,
  UsageProviderKind,
} from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import { normalizeProviderAccentColor } from "@t3tools/client-runtime/state/provider-instance-display";
import { resetCreditFailureText } from "@t3tools/client-runtime/state/usage";
import {
  type LimitPace,
  paceOf,
  paceRemainingPercent,
  remainingPercent,
  remainingPercentLabel,
  type ResetCreditChoice,
} from "@t3tools/shared/usageLimits";
import { GaugeIcon, TrendingDownIcon, TrendingUpIcon } from "lucide-react";
import { msg, T, useGT, useMessages } from "gt-react";
import { Fragment, useState } from "react";

import { useClientSettings, usePrimarySettings } from "../../hooks/useSettings";
import { cn } from "../../lib/utils";
import { environmentPresentations } from "../../state/presentation";
import { useEnvironmentScope, readEnvironmentScope } from "../../state/session";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { formatUpcomingTimestamp } from "../../timestampFormat";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Button } from "../ui/button";
import { UsageLimitsPooled } from "./UsageLimitsPooled";
import { UsagePaceBar, UsagePaceTooltip, UsageWindowDetails } from "./UsagePaceDetails";
import { formatResetsIn, usageWindowDisplayLabel } from "@t3tools/shared/usageLimitsCopy";
import { PROVIDER_PRESENTATION } from "./usageProviders";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

const PACE: Record<LimitPace, { readonly label: string; readonly icon: typeof GaugeIcon }> = {
  ahead: {
    label: msg("Ahead of pace: spending faster than the window elapses"),
    icon: TrendingUpIcon,
  },
  on: { label: msg("On pace with the window"), icon: GaugeIcon },
  under: {
    label: msg("Under pace: headroom left for the rest of the window"),
    icon: TrendingDownIcon,
  },
};

export function barColor(driver: ServerProvider["driver"]): string {
  const presentation = Object.values(PROVIDER_PRESENTATION).find(
    (entry) => entry.driverKind === driver,
  );
  return presentation?.color ?? "var(--foreground)";
}

export function PaceIcon({ pace }: { readonly pace: LimitPace }) {
  const Icon = PACE[pace].icon;
  const m = useMessages();
  return (
    <SharedTooltipTrigger
      render={
        <span
          role="img"
          aria-label={m(PACE[pace].label)}
          className="inline-flex text-muted-foreground"
        />
      }
      label={m(PACE[pace].label)}
    >
      <Icon className="size-3.5" aria-hidden />
    </SharedTooltipTrigger>
  );
}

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

export function LimitWindows({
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

const OUTCOME_TEXT: Record<ProviderConsumeResetCreditOutcome, string> = {
  reset: msg("Reset applied. Your windows have cleared."),
  nothingToReset: msg("Nothing to reset right now."),
  noCredit: msg("No reset credit left."),
  alreadyRedeemed: msg("That credit was already redeemed."),
};

export function useResetCredit(environmentId: EnvironmentId) {
  const canManageProviders = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const consume = useAtomCommand(serverEnvironment.consumeResetCredit, { reportFailure: false });
  const m = useMessages();
  // Kept after close so the dialog's text survives its exit animation.
  const [choice, setChoice] = useState<ResetCreditChoice | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);

  const redeem = async () => {
    setConfirming(false);
    if (!choice || !readEnvironmentScope(environmentId, AuthProvidersManageScope)) return;
    setBusy(true);
    setStatus(null);
    const result = await consume({ environmentId, input: choice.input });
    setBusy(false);
    if (result._tag === "Success") {
      setStatus(result.value.warning ?? m(OUTCOME_TEXT[result.value.outcome]));
      return;
    }
    setStatus(resetCreditFailureText(result, m));
  };

  const confirm = (next: ResetCreditChoice) => {
    if (!readEnvironmentScope(environmentId, AuthProvidersManageScope)) return;
    setChoice(next);
    setConfirming(true);
  };

  return { canManageProviders, choice, confirming, setConfirming, confirm, busy, status, redeem };
}

/** Require confirmation because redemption spends credits. Mount outside popovers, which stack above
 * dialogs and unmount on close. */
export function ResetCreditDialog({
  open,
  onOpenChange,
  choice,
  onConfirm,
  disabled = false,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly choice: ResetCreditChoice | null;
  readonly onConfirm: () => void;
  readonly disabled?: boolean;
}) {
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogPopup>
        <AlertDialogHeader>
          <AlertDialogTitle>
            <T>Use a reset credit?</T>
          </AlertDialogTitle>
          <AlertDialogDescription>{choice?.confirmDescription}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogClose render={<Button variant="outline" />}>
            <T>Cancel</T>
          </AlertDialogClose>
          <Button disabled={disabled} onClick={onConfirm}>
            <T>Use credit</T>
          </Button>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}

/** Advance now only on explicit refresh to avoid page repaints from ticking. */
export function UsageLimitsSection({
  selectedEnvironmentIds,
  hiddenProviders,
  now,
}: {
  readonly selectedEnvironmentIds: ReadonlySet<EnvironmentId> | null;
  readonly hiddenProviders: ReadonlySet<UsageProviderKind>;
  readonly now: number;
}) {
  const presentations = useAtomValue(environmentPresentations.presentationsWithProvidersAtom);
  const hiddenDrivers = new Set<ServerProvider["driver"]>(
    [...hiddenProviders].map((provider) => PROVIDER_PRESENTATION[provider].driverKind),
  );
  const isVisible = (driver: ServerProvider["driver"]) => !hiddenDrivers.has(driver);
  const selected = new Map(
    [...presentations].flatMap(([id, presentation]) => {
      if (selectedEnvironmentIds !== null && !selectedEnvironmentIds.has(id)) return [];
      const config = presentation.serverConfig;
      if (hiddenDrivers.size === 0 || config === null) return [[id, presentation] as const];
      return [
        [
          id,
          {
            ...presentation,
            serverConfig: {
              ...config,
              providers: config.providers.filter((provider) => isVisible(provider.driver)),
              usageLimitSources: config.usageLimitSources?.flatMap((source) => {
                const accounts = source.accounts.filter((account) => isVisible(account.driver));
                return accounts.length === 0 && source.accounts.length > 0
                  ? []
                  : [{ ...source, accounts }];
              }),
            },
          },
        ] as const,
      ];
    }),
  );
  return <UsageLimitsPooled presentations={selected} now={now} />;
}
