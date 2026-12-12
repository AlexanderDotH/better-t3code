import { useAtomValue } from "@effect/atom-react";
import { providerClients } from "@t3tools/client-runtime/provider-clients";
import type { EnvironmentId, UsageLimitsReport } from "@t3tools/contracts";
import {
  accountCreditBalance,
  bankedResetChoices,
  liveResetAccounts,
  redeemedResetCredits,
  RESET_STAGE_LABEL,
  resetRecommendation,
  resetsNeedUsageAccess,
  type ResetStage,
} from "@t3tools/shared/resetCredits";
import { limitsNotice } from "@t3tools/shared/usageLimitsCopy";
import { T, useGT, useMessages } from "gt-react-native";
import { type ReactNode, useState } from "react";
import { Modal, Platform, Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { Menu as ControlPillMenu } from "../../components/ui/Menu";
import { useMobileInterfaceTranslator } from "../../localization/useMobileInterfaceTranslator";
import { serverEnvironment } from "../../state/server";
import { LimitWindowRows, useRedeemResetCredit } from "./UsageLimitsSection";

const STAGE_CLASS: Record<ResetStage, string> = {
  low: "text-sm text-foreground-muted",
  moderate: "text-sm text-warning-foreground",
  high: "text-sm text-adaptive-emerald-600-400",
};

type Account = UsageLimitsReport["accounts"][number];

function Section({
  title,
  aside,
  children,
}: {
  readonly title: string;
  readonly aside?: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <View className="gap-3">
      <View className="flex-row items-baseline justify-between gap-3">
        <Text accessibilityRole="header" className="text-base font-t3-bold text-foreground">
          {title}
        </Text>
        {aside}
      </View>
      {children}
    </View>
  );
}

function AccountDetails({
  account,
  environmentId,
  now,
  needsUsageAccess,
}: {
  readonly account: Account;
  readonly environmentId: EnvironmentId;
  readonly now: number;
  readonly needsUsageAccess: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const { canManageProviders, busyKey, status, confirm } = useRedeemResetCredit(environmentId);
  const { limits } = account;
  const choices = bankedResetChoices(account, now, m);
  const stage = resetRecommendation(limits, now)?.stage;
  const notice = limitsNotice(limits, m);
  const balance = accountCreditBalance(limits.accountCredits, m);
  const history = redeemedResetCredits(limits);
  return (
    <View className="gap-7">
      <Section
        title={gt`Available resets`}
        aside={
          stage ? <Text className={STAGE_CLASS[stage]}>{m(RESET_STAGE_LABEL[stage])}</Text> : null
        }
      >
        <View className="overflow-hidden rounded-2xl bg-card">
          {choices.length === 0 ? (
            <Text className="px-4 py-5 text-center text-sm text-foreground-muted">
              {needsUsageAccess
                ? gt`Allow usage access for Claude in Settings → Providers to see its resets.`
                : gt`No resets available`}
            </Text>
          ) : null}
          {choices.map((choice, index) => (
            <View
              key={choice.key}
              className={
                index === 0
                  ? "min-h-[60px] flex-row items-center gap-3 px-4 py-2"
                  : "min-h-[60px] flex-row items-center gap-3 border-t border-border-subtle px-4 py-2"
              }
            >
              <SymbolView name="ticket" size={18} tintColorClassName="accent-icon-muted" />
              <View className="min-w-0 flex-1">
                <Text numberOfLines={1} className="text-base text-foreground">
                  {choice.label}
                  {choice.bankedCount > 1 ? (
                    <Text className="tabular-nums text-foreground-muted">
                      {` × ${choice.bankedCount}`}
                    </Text>
                  ) : null}
                </Text>
                {choice.detail ? (
                  <Text className="text-xs tabular-nums text-foreground-muted">
                    {choice.detail}
                  </Text>
                ) : null}
              </View>
              {choice.availableCount > 0 ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ disabled: busyKey !== null || !canManageProviders }}
                  disabled={busyKey !== null || !canManageProviders}
                  onPress={() => confirm(choice)}
                  className="min-h-[44px] justify-center rounded-full bg-subtle-strong px-4 disabled:opacity-[0.45]"
                >
                  <Text className="text-sm font-t3-medium text-foreground">
                    {busyKey === choice.key
                      ? gt({ context: "reset credit is being used" })`Using…`
                      : choice.actionLabel}
                  </Text>
                </Pressable>
              ) : null}
            </View>
          ))}
        </View>
        {status ? <Text className="text-sm text-foreground">{status}</Text> : null}
      </Section>
      <Section title={gt`Usage limits`}>
        {notice ? (
          <Text className="text-sm text-foreground-muted">{notice}</Text>
        ) : (
          <LimitWindowRows
            driver={account.driver}
            accentColor={account.accentColor}
            windows={limits.windows}
            now={now}
            paceDetails={false}
          />
        )}
      </Section>
      {balance ? (
        <View className="flex-row items-baseline justify-between gap-3">
          <Text className="text-base font-t3-bold text-foreground">
            <T>Credit balance</T>
          </Text>
          <Text className="text-base tabular-nums text-foreground">{balance}</Text>
        </View>
      ) : null}
      {history.length > 0 ? (
        <Section title={gt`Used resets`}>
          {history.map((credit) => (
            <View key={credit.id} className="flex-row justify-between gap-3">
              <Text numberOfLines={1} className="min-w-0 flex-1 text-sm text-foreground-muted">
                {credit.title ?? gt`Usage limit reset`}
              </Text>
              {credit.redeemedAt ? (
                <Text className="text-sm tabular-nums text-foreground-muted">
                  {new Date(credit.redeemedAt).toLocaleDateString(undefined, {
                    dateStyle: "medium",
                  })}
                </Text>
              ) : null}
            </View>
          ))}
        </Section>
      ) : null}
    </View>
  );
}

const driverName = (account: Account) =>
  account.displayName ?? providerClients.get(account.driver)?.label ?? account.driver;

function ResetManagementDialog({
  report,
  environmentId,
  onClose,
}: {
  readonly report: UsageLimitsReport;
  readonly environmentId: EnvironmentId;
  readonly onClose: () => void;
}) {
  const translator = useMobileInterfaceTranslator();
  const insets = useSafeAreaInsets();
  const serverConfig = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const [selectedId, setSelectedId] = useState(report.accounts[0]?.id);
  const [openedAt] = useState(Date.now);
  const accounts = liveResetAccounts(report, serverConfig, openedAt);
  const initial = report.accounts[0];
  const account =
    accounts.find((entry) => entry.id === selectedId) ??
    (selectedId === initial?.id && initial?.email
      ? accounts.find((entry) => entry.email === initial.email)
      : undefined) ??
    accounts[0];
  return (
    <Modal
      visible
      presentationStyle="pageSheet"
      animationType="slide"
      onRequestClose={onClose}
      onDismiss={onClose}
    >
      <View className="flex-1 bg-sheet" accessibilityViewIsModal>
        <View className="flex-row items-center justify-between gap-3 border-b border-border p-5">
          <Text accessibilityRole="header" className="flex-1 text-lg font-t3-bold text-foreground">
            {translator.message("mobile.ui.manageResets")}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={translator.message("mobile.ui.closeResetManagement")}
            hitSlop={12}
            onPress={onClose}
            className="size-11 items-center justify-center"
          >
            <SymbolView name="xmark" size={18} tintColorClassName="accent-icon" />
          </Pressable>
        </View>
        <ScrollView
          contentContainerClassName="gap-5 p-5"
          contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
        >
          {accounts.length > 1 ? (
            <View className="flex-row flex-wrap gap-2">
              {accounts.map((entry, index) => (
                <Pressable
                  key={entry.id}
                  onPress={() => setSelectedId(entry.id)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: account?.id === entry.id }}
                  className={
                    entry.id === account?.id
                      ? "min-h-[44px] justify-center rounded-full bg-primary/15 px-3 py-2"
                      : "min-h-[44px] justify-center rounded-full bg-subtle-strong px-3 py-2"
                  }
                >
                  <Text className="text-sm font-t3-medium text-foreground">
                    {driverName(entry)}
                    {accounts.filter((other) => other.driver === entry.driver).length > 1
                      ? ` · ${index + 1}`
                      : ""}
                  </Text>
                </Pressable>
              ))}
            </View>
          ) : null}
          {account ? (
            <>
              <Text className="text-xs text-foreground-muted">
                {driverName(account)}
                {account.plan ? ` · ${account.plan}` : ""}
              </Text>
              <AccountDetails
                key={`${account.id}:${account.email ?? account.limits.credentialFingerprint ?? ""}`}
                account={account}
                environmentId={environmentId}
                now={Math.max(openedAt, Date.parse(account.limits.checkedAt))}
                needsUsageAccess={resetsNeedUsageAccess(account, serverConfig)}
              />
            </>
          ) : (
            <Text className="text-sm text-foreground-muted">
              {translator.message("mobile.ui.noAccountUsageDataIsAvailable")}
            </Text>
          )}
        </ScrollView>
      </View>
    </Modal>
  );
}

export function UsageResetMenu({
  report,
  environmentId,
}: {
  readonly report: UsageLimitsReport;
  readonly environmentId: EnvironmentId;
}) {
  const translator = useMobileInterfaceTranslator();
  const [open, setOpen] = useState(false);
  return (
    <>
      <ControlPillMenu
        actions={[
          {
            id: "manage-resets",
            title: translator.message("mobile.ui.manageResets"),
            image: Platform.OS === "ios" ? "ticket" : "ic_menu_manage",
          },
        ]}
        onPressAction={({ nativeEvent }) => {
          if (nativeEvent.event === "manage-resets") setOpen(true);
        }}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={translator.message("mobile.ui.usageLimitOptions")}
          hitSlop={12}
          className="p-1 active:opacity-60"
        >
          <SymbolView name="ellipsis" size={16} tintColorClassName="accent-icon-muted" />
        </Pressable>
      </ControlPillMenu>
      {open ? (
        <ResetManagementDialog
          report={report}
          environmentId={environmentId}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}
