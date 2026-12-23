import type { ServerProviderUsageWindow } from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import {
  mobileRemainingLabel,
  mobileUsageHistory,
  mobileUsageNumber,
} from "@t3tools/shared/mobileUsage";
import { dailyUsagePace, remainingPercent } from "@t3tools/shared/usageLimits";
import { usageWindowDisplayLabel } from "@t3tools/shared/usageLimitsCopy";
import { msg } from "gt-i18n";
import { type ReactNode, useState } from "react";
import { Text, View } from "nitro-ui-renderer";

import { resetLabels } from "../features/usage/limitLabels.ts";
import { useFormattingLocale, useMessages } from "../i18n/messages.ts";
import { Icon } from "../ui/Icon.tsx";
import { Pressable } from "../ui/Pressable.tsx";
import { useTheme } from "../ui/theme.ts";

export function BetterT3DailyBudget(props: {
  readonly window: ServerProviderUsageWindow;
  readonly now: number;
  readonly account: string | null;
  readonly expanded: boolean;
}) {
  const theme = useTheme();
  const m = useMessages();
  const locale = useFormattingLocale();
  const pace = dailyUsagePace(
    props.window,
    props.now,
    DEFAULT_CLIENT_SETTINGS.usagePacingWorkdayHours,
  );
  const history = props.expanded ? mobileUsageHistory(props.window, locale) : [];
  if (!pace && !history.length) return null;
  const exceeded = pace?.status === "exceeded";
  return (
    <View layout={{ gap: 4 }}>
      {props.account ? (
        <Text fontSize={12} color={theme.secondary} numberOfLines={0}>
          {props.account}
        </Text>
      ) : null}
      {pace ? (
        <View
          layout={{ padding: exceeded ? 8 : 0 }}
          style={exceeded ? { background: theme.warningBackground, cornerRadius: 8 } : {}}
        >
          <Text
            fontSize={14}
            color={exceeded ? theme.warningForeground : theme.foreground}
            numberOfLines={0}
          >
            {pace.todayUsedPercent === null
              ? m(msg("Daily budget unavailable"))
              : `${exceeded ? m(msg("Daily budget exceeded")) : m(msg("Daily budget"))} · ${mobileUsageNumber(pace.todayUsedPercent, locale)}% / ${mobileUsageNumber(pace.dailyBudgetPercent, locale)}%`}
          </Text>
        </View>
      ) : null}
      {props.expanded && pace && pace.todayUsedPercent !== null ? (
        <Text fontSize={13} color={theme.secondary} numberOfLines={0}>
          {`${m(msg("Budget per hour"))} · ${mobileUsageNumber(pace.hourlyBudgetPercent, locale)}%`}
        </Text>
      ) : null}
      {history.length ? (
        <View layout={{ gap: 4 }}>
          <Text fontSize={13} fontWeight="medium" color={theme.secondary}>
            {m(msg("Usage history"))}
          </Text>
          {history.map((point) => (
            <View key={point.key} layout={{ flexDirection: "row", gap: 8 }}>
              <Text layout={{ flex: 1 }} fontSize={13} color={theme.secondary} numberOfLines={0}>
                {point.at}
              </Text>
              <Text fontSize={13} color={theme.foreground}>
                {point.used + "%"}
              </Text>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

export function BetterT3QuotaWindowRow(props: {
  readonly window: ServerProviderUsageWindow;
  readonly now: number;
}) {
  const theme = useTheme();
  const m = useMessages();
  const locale = useFormattingLocale();
  const { window } = props;
  const reset = resetLabels(window, props.now, m);
  return (
    <View layout={{ gap: 4, paddingTop: 4, paddingBottom: 4 }}>
      <View
        layout={{
          flexDirection: "row",
          flexWrap: "wrap",
          justifyContent: "space-between",
          gap: 8,
        }}
      >
        <Text fontSize={14} color={theme.foreground} numberOfLines={0} layout={{ flexShrink: 1 }}>
          {usageWindowDisplayLabel(window.label, m)}
        </Text>
        <Text fontSize={14} color={theme.secondary} numberOfLines={0}>
          {`${m(msg`${{ remaining: mobileRemainingLabel(window, locale) }}% left`)} · ${reset?.full ?? m(msg("Reset time unavailable"))}`}
        </Text>
      </View>
      <View
        layout={{ height: 8, overflow: "hidden" }}
        style={{ background: theme.subtle, cornerRadius: 4 }}
      >
        <View
          layout={{ height: 8, width: `${remainingPercent(window)}%` }}
          style={{ background: theme.foreground, cornerRadius: 4 }}
        />
      </View>
    </View>
  );
}

export function useBetterT3ExpandedPools() {
  const [expandedDrivers, setExpandedDrivers] = useState<ReadonlySet<string>>(() => new Set());
  return {
    has: (driver: string) => expandedDrivers.has(driver),
    toggle: (driver: string) =>
      setExpandedDrivers((current) => {
        const next = new Set(current);
        if (next.has(driver)) next.delete(driver);
        else next.add(driver);
        return next;
      }),
  };
}

export function BetterT3UsagePoolHeader(props: {
  readonly expanded: boolean;
  readonly onToggle: () => void;
  readonly label: string;
  readonly children: ReactNode;
}) {
  const theme = useTheme();
  const m = useMessages();
  const { expanded } = props;
  return (
    <Pressable
      layout={{
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        paddingLeft: 4,
        minHeight: 48,
      }}
      onPress={props.onToggle}
    >
      {props.children}
      <Text
        fontSize={16}
        fontWeight="medium"
        color={theme.foreground}
        layout={{ flex: 1 }}
        numberOfLines={0}
      >
        {props.label}
      </Text>
      <Text fontSize={14} color={theme.secondary} layout={{ flexShrink: 1 }} numberOfLines={0}>
        {expanded ? m(msg("Hide details")) : m(msg("Show details"))}
      </Text>
      <Icon name={expanded ? "chevron.up" : "chevron.down"} size={14} color={theme.secondary} />
    </Pressable>
  );
}
