import { useAtomValue } from "@effect/atom-react";
import type { ServerProviderUsageWindow } from "@t3tools/contracts";
import { dailyUsagePace } from "@t3tools/shared/usageLimits";
import { AsyncResult } from "effect/reactivity";
import { View } from "react-native";
import { useGT } from "gt-react-native";
import { mobileUsageHistory } from "@t3tools/shared/mobileUsage";
import { useFormattingLocale } from "../../i18n/formattingLocale";

import { AppText } from "../../components/ui/AppText";
import { useMobileInterfaceTranslator } from "../../localization/useMobileInterfaceTranslator";
import { mobilePreferencesAtom } from "../../state/preferences";
import { InsightValue } from "../diagnostics/InsightsSheet";

export function UsagePaceDetails(props: {
  readonly window: ServerProviderUsageWindow;
  readonly now: number;
  readonly accountLabel?: string | undefined;
  readonly compact?: boolean;
}) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const translator = useMobileInterfaceTranslator();
  const result = useAtomValue(mobilePreferencesAtom);
  const preferences = AsyncResult.getOrElse(result, () => null);
  const pace = dailyUsagePace(props.window, props.now, preferences?.usagePacingWorkdayHours ?? 8);
  const history = props.compact ? [] : mobileUsageHistory(props.window, locale);
  if (preferences?.usagePacingEnabled === false || (!pace && !history.length)) return null;
  const percent = (value: number) => `${translator.number(value, { maximumFractionDigits: 1 })}%`;
  return (
    <View className="gap-1 py-2">
      {props.accountLabel ? (
        <AppText className="text-xs text-foreground-muted">{props.accountLabel}</AppText>
      ) : null}
      {pace ? (
        <AppText
          className={
            pace.status === "exceeded"
              ? "rounded-lg bg-warning p-2 text-sm font-t3-medium text-warning-foreground"
              : "text-sm text-foreground"
          }
        >
          {pace.todayUsedPercent === null
            ? gt`Daily budget unavailable`
            : `${pace.status === "exceeded" ? gt`Daily budget exceeded` : gt`Daily budget`} · ${percent(pace.todayUsedPercent)} / ${percent(pace.dailyBudgetPercent)}`}
        </AppText>
      ) : null}
      {!props.compact && pace ? (
        pace.todayUsedPercent === null ? (
          <AppText className="text-xs text-foreground-muted">
            {translator.message("mobile.insights.pace.needsHistory")}
          </AppText>
        ) : (
          <>
            <AppText className="text-sm text-foreground">
              {translator.message(`mobile.insights.pace.${pace.status}`)}
            </AppText>
            <InsightValue
              label={translator.message("mobile.insights.pace.observed")}
              value={percent(pace.todayUsedPercent)}
            />
            <InsightValue
              label={translator.message("mobile.insights.pace.budget", {
                hours: pace.workdayHours,
              })}
              value={percent(pace.dailyBudgetPercent)}
            />
            <InsightValue
              label={translator.message("mobile.insights.pace.hourly")}
              value={percent(pace.hourlyBudgetPercent)}
            />
            <InsightValue
              label={translator.message(
                pace.todayBalancePercent < 0
                  ? "mobile.insights.pace.overdrawn"
                  : "mobile.insights.pace.remaining",
              )}
              value={percent(Math.abs(pace.todayBalancePercent))}
            />
            {pace.todayBudgetUsedPercent !== null ? (
              <InsightValue
                label={translator.message("mobile.insights.pace.allowanceUsed")}
                value={percent(pace.todayBudgetUsedPercent)}
              />
            ) : null}
            {pace.catchUpRemainingPercent > 0 ? (
              <InsightValue
                label={translator.message("mobile.insights.pace.catchUp")}
                value={percent(pace.catchUpRemainingPercent)}
              />
            ) : null}
          </>
        )
      ) : null}
      {history.length > 0 ? (
        <>
          <AppText className="text-xs font-t3-medium text-foreground-muted">{gt`Usage history`}</AppText>
          {history.map((point) => (
            <InsightValue key={point.key} label={point.at} value={point.used + "%"} />
          ))}
        </>
      ) : null}
    </View>
  );
}
