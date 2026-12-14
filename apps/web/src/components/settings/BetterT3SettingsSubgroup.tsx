import {
  BETTER_T3_SETTINGS_SUBGROUPS,
  type BetterT3SettingsSubgroupId,
} from "@t3tools/client-runtime/better-t3-settings-layout";
import type { ReactNode } from "react";

import { useInterfaceTranslator } from "../../hooks/useInterfaceTranslator";
import { AdvancedSettings } from "./AdvancedSettings";
import { SettingsGroup } from "./SettingsGroup";

/** A titled group of related settings, the one layout every Better T3 page is built from. */
export function BetterT3SettingsSubgroup({
  groupId,
  title,
  hideTitle = false,
  collapsible = false,
  children,
}: {
  readonly groupId: BetterT3SettingsSubgroupId;
  readonly title?: string;
  readonly hideTitle?: boolean;
  readonly collapsible?: boolean;
  readonly children: ReactNode;
}) {
  const translator = useInterfaceTranslator();
  const group = BETTER_T3_SETTINGS_SUBGROUPS.find((candidate) => candidate.id === groupId);
  const label = title ?? (group ? translator.message(group.titleMessageId) : groupId);
  return (
    <div data-better-t3-subgroup={groupId} className="space-y-2.5">
      {hideTitle || collapsible ? null : (
        <h3 className="px-3 text-sm text-foreground/70 sm:px-4">{label}</h3>
      )}
      <SettingsGroup>
        {collapsible ? (
          <AdvancedSettings label={label} targetIds={group?.targetIds ?? []} keepMounted>
            {children}
          </AdvancedSettings>
        ) : (
          children
        )}
      </SettingsGroup>
    </div>
  );
}
