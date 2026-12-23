import type { ServerProviderUsageWindow } from "@t3tools/contracts";
import { paceOf } from "@t3tools/shared/usageLimits";
import type { ReactNode } from "react";

import { UsagePaceLabel, UsageWindowDetails } from "../../components/usage/UsagePaceDetails";
import { useClientSettings } from "../../hooks/useSettings";

export {
  UsagePaceBar as BetterT3UsagePaceBar,
  UsagePaceTooltip as BetterT3UsagePaceTooltip,
} from "../../components/usage/UsagePaceDetails";

/** Whether the pace label has something to say for this window, so its row shows up at all. */
export function useBetterT3UsagePaceShown(window: ServerProviderUsageWindow, now: number): boolean {
  const pacingEnabled = useClientSettings((settings) => settings.usagePacingEnabled);
  return pacingEnabled && paceOf(window, now) !== null;
}

/** Pace and reset countdown of a window; the plain reset text while pacing is switched off. */
export function BetterT3UsageWindowDetails(props: {
  readonly window: ServerProviderUsageWindow;
  readonly now: number;
  readonly children: ReactNode;
}) {
  const pacingEnabled = useClientSettings((settings) => settings.usagePacingEnabled);
  return pacingEnabled ? (
    <UsageWindowDetails window={props.window} now={props.now} resetTooltip={false} />
  ) : (
    props.children
  );
}

/** The "even pace" value of a window with the pace label beside it. */
export function BetterT3UsageEvenPace(props: {
  readonly window: ServerProviderUsageWindow;
  readonly now: number;
  readonly children: ReactNode;
}) {
  const pacingEnabled = useClientSettings((settings) => settings.usagePacingEnabled);
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      {props.children}
      {pacingEnabled ? <UsagePaceLabel pace={paceOf(props.window, props.now)} /> : null}
    </span>
  );
}
