import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { useGT } from "gt-react";

import { useInterfaceTranslator } from "../../hooks/useInterfaceTranslator";
import { updateClientSettings, useClientSettings } from "../../hooks/useSettings";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { SettingResetButton, SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

const COMPOSER_LAYOUTS = ["current", "classic"] as const;

export function ComposerLayoutSettings() {
  const gt = useGT();
  const translate = useInterfaceTranslator().message;
  const searchableSetting = useSearchableSetting();
  const layout = useClientSettings((settings) => settings.composerLayout);
  const collapseOnScroll = useClientSettings((settings) => settings.composerCollapseOnScroll);
  const layoutLabel = translate("settings.composer.layout.label");
  const collapseRow = searchableSetting("composer-collapse");
  return (
    <>
      <SettingsRow
        {...searchableSetting("composer-layout")}
        title={layoutLabel}
        description={translate("settings.composer.layout.description")}
        resetAction={
          layout !== DEFAULT_CLIENT_SETTINGS.composerLayout ? (
            <SettingResetButton
              ariaLabel={translate("settings.common.resetAria", { label: layoutLabel })}
              onClick={() =>
                updateClientSettings({ composerLayout: DEFAULT_CLIENT_SETTINGS.composerLayout })
              }
            />
          ) : null
        }
        control={
          <Select
            value={layout}
            onValueChange={(value) => {
              const composerLayout = COMPOSER_LAYOUTS.find((candidate) => candidate === value);
              if (composerLayout) updateClientSettings({ composerLayout });
            }}
          >
            <SelectTrigger size="sm" className="w-full sm:w-40" aria-label={layoutLabel}>
              <SelectValue>{translate(`settings.composer.layout.${layout}`)}</SelectValue>
            </SelectTrigger>
            <SelectPopup align="end" alignItemWithTrigger={false}>
              {COMPOSER_LAYOUTS.map((candidate) => (
                <SelectItem hideIndicator key={candidate} value={candidate}>
                  {translate(`settings.composer.layout.${candidate}`)}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        }
      />
      <SettingsRow
        {...collapseRow}
        description={gt`Collapse the composer to one line when you scroll the conversation. Focus it or start typing to expand it again.`}
        resetAction={
          collapseOnScroll !== DEFAULT_CLIENT_SETTINGS.composerCollapseOnScroll ? (
            <SettingResetButton
              ariaLabel={translate("settings.common.resetAria", { label: collapseRow.title })}
              onClick={() =>
                updateClientSettings({
                  composerCollapseOnScroll: DEFAULT_CLIENT_SETTINGS.composerCollapseOnScroll,
                })
              }
            />
          ) : null
        }
        control={
          <Switch
            checked={collapseOnScroll}
            onCheckedChange={(checked) =>
              updateClientSettings({ composerCollapseOnScroll: Boolean(checked) })
            }
            aria-label={collapseRow.title}
          />
        }
      />
    </>
  );
}
