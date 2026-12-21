import { Fragment } from "react";
import { mobileResetScope } from "@t3tools/client-runtime/mobile-setting-reset";
import { SettingReset } from "./components/SettingReset";
import * as Duration from "effect/Duration";
import {
  resolveServerBackgroundActivitySettings,
  getBackgroundActivityPresetSettings,
  normalizeServerBackgroundActivitySettings,
} from "@t3tools/shared/backgroundActivitySettings";
import type { ServerSettings, ServerSettingsPatch } from "@t3tools/contracts";
import { useMobileInterfaceTranslator } from "../../localization/useMobileInterfaceTranslator";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";
import { ProjectSettingsNumberRow } from "./ProjectSettingsNumberRow";
import { buildBackgroundActivityOverridePatch } from "./server-controls-settings";
import type { ScopedMobileSettingsTarget } from "./settings-scoped-server";

export function BackgroundActivityOverrides(props: {
  readonly targets: readonly ScopedMobileSettingsTarget[];
  readonly disabledFor: (key: string) => boolean;
  readonly writeEach: (patch: (settings: ServerSettings) => ServerSettingsPatch) => void;
}) {
  const translator = useMobileInterfaceTranslator();
  const resolved = props.targets.map((target) =>
    resolveServerBackgroundActivitySettings(target.settings),
  );
  const first = resolved[0];
  if (!first) return null;
  const disabled = props.disabledFor("backgroundActivity");
  const scope = mobileResetScope(props.targets);
  const reset = (key: keyof ServerSettings["backgroundActivity"]["overrides"], label: string) =>
    props.targets.some(
      (t) => normalizeServerBackgroundActivitySettings(t.settings).overrides[key] !== undefined,
    ) ? (
      <SettingReset
        label={label}
        scope={scope}
        disabled={disabled || props.disabledFor(`backgroundActivity.overrides.${key}`)}
        onReset={() =>
          props.writeEach((settings) =>
            buildBackgroundActivityOverridePatch(settings, {
              [key]: getBackgroundActivityPresetSettings(
                resolveServerBackgroundActivitySettings(settings).profile,
              )[key],
            }),
          )
        }
      />
    ) : null;
  return (
    <SettingsSection title={translator.message("mobile.projects.background.overrides")}>
      {(
        [
          "automaticGitFetchInterval",
          "hostPowerMonitorActiveInterval",
          "hostPowerMonitorIdleInterval",
        ] as const
      ).map((key) => (
        <Fragment key={key}>
          <ProjectSettingsNumberRow
            label={translator.message(`mobile.projects.background.${key}`)}
            value={Duration.toSeconds(first[key])}
            mixed={resolved.some(
              (settings) => Duration.toMillis(settings[key]) !== Duration.toMillis(first[key]),
            )}
            minimum={key === "automaticGitFetchInterval" ? 0 : 5}
            disabled={disabled || props.disabledFor(`backgroundActivity.overrides.${key}`)}
            onCommit={(seconds) => {
              if (seconds !== null)
                props.writeEach((settings) =>
                  buildBackgroundActivityOverridePatch(settings, {
                    [key]: Duration.seconds(seconds),
                  }),
                );
            }}
          />
          {reset(key, translator.message(`mobile.projects.background.${key}`))}
        </Fragment>
      ))}
      {(
        [
          "pauseWhenHostLocked",
          "pauseWhenHostLowPower",
          "pauseWhenClientLowPower",
          "pauseWhenOnBattery",
        ] as const
      ).map((key) => (
        <Fragment key={key}>
          <SettingsSwitchRow
            icon="pause"
            label={translator.message(`mobile.projects.background.${key}`)}
            value={resolved.some((settings) => settings[key] !== first[key]) ? null : first[key]}
            disabled={disabled || props.disabledFor(`backgroundActivity.overrides.${key}`)}
            onValueChange={(value) =>
              props.writeEach((settings) =>
                buildBackgroundActivityOverridePatch(settings, { [key]: value }),
              )
            }
          />
          {reset(key, translator.message(`mobile.projects.background.${key}`))}
        </Fragment>
      ))}
    </SettingsSection>
  );
}
