import type { ThreadDetailsUsageLimitsInput } from "../../components/chat/ThreadDetailsUsage";
import { Button } from "../../components/ui/button";
import { type EnvironmentId } from "@t3tools/contracts";
import { ThreadDetailsSection } from "../../components/chat/ThreadDetailsSection";
import { UsageLimitsAccounts } from "../../components/usage/UsageLimitsAccounts";
import { UsageResetMenu } from "../../components/usage/ResetManagementDialog";
import { XIcon } from "lucide-react";
import { useGT } from "gt-react";
/** The composer's usage limits notice as a card section: the same report, reset menu and dismiss. */
export function ThreadDetailsUsageLimits({
  environmentId,
  report,
  onDismiss,
}: ThreadDetailsUsageLimitsInput & { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  return (
    <ThreadDetailsSection
      headingId="thread-details-usage-limits-heading"
      title={gt`Usage limits`}
      actions={
        <>
          <UsageResetMenu report={report} environmentId={environmentId} />
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={gt`Dismiss usage limits`}
            onClick={onDismiss}
          >
            <XIcon className="size-3.5" />
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3 px-2.5 pb-0.5">
        <UsageLimitsAccounts report={report} stacked />
      </div>
    </ThreadDetailsSection>
  );
}
