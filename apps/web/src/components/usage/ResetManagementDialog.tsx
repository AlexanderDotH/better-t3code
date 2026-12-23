import type { EnvironmentId, UsageLimitsReport } from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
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
import { T, useGT, useMessages } from "gt-react";
import { MoreHorizontalIcon, TicketIcon } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { useFormattingLocale } from "../../i18n/I18nProvider";
import { environmentPresentations } from "../../state/presentation";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { providerClients } from "../settings/providerDriverMeta";
import { AccountSummary } from "./AccountSummary";
import { BetterT3LimitWindows as LimitWindows } from "../../betterT3/usage/LimitWindows";
import { ResetCreditDialog, useResetCredit } from "./UsageLimits";

const STAGE_CLASS: Record<ResetStage, string> = {
  low: "text-muted-foreground",
  moderate: "text-warning-foreground",
  high: "text-success-foreground",
};

function Section({
  title,
  aside,
  children,
}: {
  readonly title: string;
  readonly aside?: ReactNode;
  readonly children: ReactNode;
}) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="space-y-2">
      <div className="flex items-baseline justify-between gap-3">
        <h3 id={id} className="text-sm font-medium">
          {title}
        </h3>
        {aside}
      </div>
      {children}
    </section>
  );
}

function AccountDetails({
  account,
  environmentId,
  now,
  needsUsageAccess,
}: {
  readonly account: UsageLimitsReport["accounts"][number];
  readonly environmentId: EnvironmentId;
  readonly now: number;
  readonly needsUsageAccess: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const locale = useFormattingLocale();
  const redeem = useResetCredit(environmentId);
  const { limits } = account;
  const choices = bankedResetChoices(account, now, m);
  const stage = resetRecommendation(limits, now)?.stage;
  const notice = limitsNotice(limits, m);
  const balance = accountCreditBalance(limits.accountCredits, m);
  const history = redeemedResetCredits(limits);
  return (
    <div className="space-y-6">
      <Section
        title={gt`Available resets`}
        aside={
          stage ? (
            <span className={`text-xs ${STAGE_CLASS[stage]}`}>{m(RESET_STAGE_LABEL[stage])}</span>
          ) : null
        }
      >
        {choices.length > 0 ? (
          <ul className="divide-y divide-border/60 rounded-lg border border-border/60">
            {choices.map((choice) => (
              <li key={choice.key} className="flex min-h-13 items-center gap-3 px-3 py-2">
                <TicketIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm">
                    {choice.label}
                    {choice.bankedCount > 1 ? (
                      <span className="text-muted-foreground tabular-nums">
                        {` × ${choice.bankedCount}`}
                      </span>
                    ) : null}
                  </p>
                  {choice.detail ? (
                    <p className="text-xs text-muted-foreground tabular-nums">{choice.detail}</p>
                  ) : null}
                </div>
                {choice.availableCount > 0 ? (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={redeem.busy || !redeem.canManageProviders}
                    onClick={() => redeem.confirm(choice)}
                  >
                    {redeem.busy && redeem.choice?.key === choice.key
                      ? gt`Using…`
                      : choice.actionLabel}
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        ) : (
          <p className="rounded-lg border border-dashed border-border/60 px-3 py-4 text-center text-sm text-balance text-muted-foreground">
            {needsUsageAccess
              ? gt`Allow usage access for Claude in Settings → Providers to see its resets.`
              : gt`No resets available`}
          </p>
        )}
        {redeem.status ? (
          <p role="status" className="text-xs text-muted-foreground">
            {redeem.status}
          </p>
        ) : null}
      </Section>
      <Section title={gt`Usage limits`}>
        {notice ? (
          <p className="text-sm text-muted-foreground">{notice}</p>
        ) : (
          <LimitWindows
            driver={account.driver}
            accentColor={account.accentColor}
            windows={limits.windows}
            now={now}
          />
        )}
      </Section>
      {balance ? (
        <div className="flex items-baseline justify-between gap-3 text-sm">
          <span className="font-medium">
            <T>Credit balance</T>
          </span>
          <span className="tabular-nums">{balance}</span>
        </div>
      ) : null}
      {history.length > 0 ? (
        <Section title={gt`Used resets`}>
          <ul className="space-y-1 text-sm text-muted-foreground">
            {history.map((credit) => (
              <li key={credit.id} className="flex justify-between gap-3">
                <span className="min-w-0 truncate">{credit.title ?? gt`Usage limit reset`}</span>
                {credit.redeemedAt ? (
                  <time dateTime={credit.redeemedAt} className="shrink-0 tabular-nums">
                    {new Date(credit.redeemedAt).toLocaleDateString(locale, {
                      dateStyle: "medium",
                    })}
                  </time>
                ) : null}
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
      <ResetCreditDialog
        open={redeem.confirming}
        onOpenChange={redeem.setConfirming}
        choice={redeem.choice}
        onConfirm={() => void redeem.redeem()}
        disabled={!redeem.canManageProviders}
      />
    </div>
  );
}

export function ResetManagementDialog({
  report,
  environmentId,
  open,
  onOpenChange,
}: {
  readonly report: UsageLimitsReport;
  readonly environmentId: EnvironmentId;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const gt = useGT();
  const presentations = useAtomValue(environmentPresentations.presentationsWithProvidersAtom);
  const config = presentations.get(environmentId)?.serverConfig;
  const [selectedId, setSelectedId] = useState(report.accounts[0]?.id);
  const [openedAt] = useState(Date.now);
  const accounts = liveResetAccounts(report, config, openedAt);
  const initial = report.accounts[0];
  const account =
    accounts.find((entry) => entry.id === selectedId) ??
    (selectedId === initial?.id && initial?.email
      ? accounts.find((entry) => entry.email === initial.email)
      : undefined) ??
    accounts[0];
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>
            <T>Manage resets</T>
          </DialogTitle>
          {account ? (
            <DialogDescription render={<div />}>
              <AccountSummary account={account} />
            </DialogDescription>
          ) : null}
        </DialogHeader>
        <DialogPanel>
          {accounts.length > 1 ? (
            <div className="flex flex-wrap gap-2" role="group" aria-label={gt`Account`}>
              {accounts.map((entry, index) => (
                <Button
                  key={entry.id}
                  size="sm"
                  variant={entry.id === account?.id ? "secondary" : "outline"}
                  aria-pressed={entry.id === account?.id}
                  onClick={() => setSelectedId(entry.id)}
                >
                  {entry.displayName ?? providerClients.get(entry.driver)?.label ?? entry.driver}
                  {accounts.filter((other) => other.driver === entry.driver).length > 1
                    ? ` · ${index + 1}`
                    : ""}
                </Button>
              ))}
            </div>
          ) : null}
          {account ? (
            <AccountDetails
              key={`${account.id}:${account.email ?? account.limits.credentialFingerprint ?? ""}`}
              account={account}
              environmentId={environmentId}
              now={Math.max(openedAt, Date.parse(account.limits.checkedAt))}
              needsUsageAccess={resetsNeedUsageAccess(account, config)}
            />
          ) : (
            <p className="text-sm text-muted-foreground">
              <T>No account usage data is available.</T>
            </p>
          )}
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}

export function UsageResetMenu({
  report,
  environmentId,
}: {
  readonly report: UsageLimitsReport;
  readonly environmentId: EnvironmentId;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Menu>
        <MenuTrigger
          render={<Button size="icon-xs" variant="ghost" aria-label={gt`Usage limit options`} />}
        >
          <MoreHorizontalIcon className="size-3.5" />
        </MenuTrigger>
        <MenuPopup align="end">
          <MenuItem onClick={() => setOpen(true)}>
            <TicketIcon />
            <T>Manage resets</T>
          </MenuItem>
        </MenuPopup>
      </Menu>
      {open ? (
        <ResetManagementDialog
          report={report}
          environmentId={environmentId}
          open={open}
          onOpenChange={setOpen}
        />
      ) : null}
    </>
  );
}
