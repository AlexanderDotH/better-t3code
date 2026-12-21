import { useGT } from "gt-react";
import type { EnvironmentId } from "@t3tools/contracts";
import { useEnvironmentSettings, useUpdateEnvironmentSettings } from "../../hooks/useSettings";
import { Switch } from "../ui/switch";
import { BetterT3SettingsSubgroup } from "./BetterT3SettingsSubgroup";
import { SettingsRow, SettingsSearchTarget } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

export function UsagePacingSettings({ environmentId }: { environmentId: EnvironmentId }) {
  const gt = useGT();
  const settings = useEnvironmentSettings(environmentId);
  const updateSettings = useUpdateEnvironmentSettings(environmentId);
  const placementRow = useSearchableSetting()("usage-limits-placement");
  return (
    <SettingsSearchTarget id="usage-pacing" className="space-y-6">
      <BetterT3SettingsSubgroup groupId="usage-display" hideTitle>
        <SettingsRow
          title={gt`Show usage pace`}
          description={gt`Show a daily allowance and pace guidance beside subscription limits. Saved on this device.`}
          control={
            <Switch
              aria-label={gt`Show usage pace`}
              checked={settings.usagePacingEnabled}
              onCheckedChange={(usagePacingEnabled) => updateSettings({ usagePacingEnabled })}
            />
          }
        />
        <SettingsRow
          {...placementRow}
          description={gt`Show the usage limits from /usage-limits in the thread details card instead of above the composer. They stay above the composer while the card is closed or does not fit beside the chat. Saved on this device.`}
          control={
            <Switch
              aria-label={placementRow.title}
              checked={settings.usageLimitsInThreadDetails}
              onCheckedChange={(usageLimitsInThreadDetails) =>
                updateSettings({ usageLimitsInThreadDetails })
              }
            />
          }
        />
      </BetterT3SettingsSubgroup>
      <BetterT3SettingsSubgroup groupId="daily-budget" hideTitle>
        <SettingsRow
          id="usage-hard-budget"
          title={gt`Hard daily budget`}
          description={gt`Stop when the environment’s daily allowance and catch-up are used, or weekly usage cannot be verified. Applies to every connected client. Provider usage reporting can delay the stop.`}
          control={
            <Switch
              aria-label={gt`Hard daily budget`}
              checked={settings.usageHardBudgetEnabled}
              onCheckedChange={(usageHardBudgetEnabled) =>
                updateSettings({ usageHardBudgetEnabled })
              }
            />
          }
        />
      </BetterT3SettingsSubgroup>
      <BetterT3SettingsSubgroup groupId="workday" hideTitle>
        <SettingsRow
          id="usage-workday"
          title={gt`8-hour workday`}
          description={gt`Start with the first observed usage each local day. Turn off for a full 24-hour calendar day. Both modes include weekends.`}
          control={
            <Switch
              aria-label={gt`8-hour workday`}
              disabled={!settings.usagePacingEnabled}
              checked={settings.usagePacingWorkdayHours === 8}
              onCheckedChange={(enabled) =>
                updateSettings({ usagePacingWorkdayHours: enabled ? 8 : 24 })
              }
            />
          }
        />
      </BetterT3SettingsSubgroup>
    </SettingsSearchTarget>
  );
}
