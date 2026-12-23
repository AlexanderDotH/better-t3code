import { resetManagementReport } from "@t3tools/shared/resetCredits";
import type { LimitAccount } from "@t3tools/shared/usageLimits";
import { useGT } from "gt-react";
import { create } from "zustand";

import { ResetManagementDialog } from "../../components/usage/ResetManagementDialog";
import { Button } from "../../components/ui/button";
import { PopoverClose } from "../../components/ui/popover";

// The dialog outlives the popover that opens it, so the account it manages lives outside both.
const useResetManagementStore = create<{ readonly account: LimitAccount | null }>(() => ({
  account: null,
}));

/** Closes the popover it sits in and opens reset management for its account. */
export function BetterT3ManageResetsButton(props: {
  readonly account: LimitAccount;
  readonly canManageProviders: boolean;
}) {
  const gt = useGT();
  if (!props.canManageProviders) return null;
  return (
    <PopoverClose
      render={<Button size="xs" variant="outline" />}
      onClick={() => useResetManagementStore.setState({ account: props.account })}
    >
      {gt`Manage resets`}
    </PopoverClose>
  );
}

export function BetterT3ResetManagement(props: { readonly now: number }) {
  const managing = useResetManagementStore((state) => state.account);
  return managing?.redeem ? (
    <ResetManagementDialog
      report={resetManagementReport(managing, props.now)}
      environmentId={managing.redeem.environmentId}
      open
      onOpenChange={(open) => {
        if (!open) useResetManagementStore.setState({ account: null });
      }}
    />
  ) : null;
}
