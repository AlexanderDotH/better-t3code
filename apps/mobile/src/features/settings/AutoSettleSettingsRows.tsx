import { SettingReset } from "./components/SettingReset";
import { useEnvironmentsWithScope, readEnvironmentScope } from "../../state/session";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { AppText as Text, AppTextInput as TextInput } from "../../components/ui/AppText";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { useEnvironments } from "../../state/environments";
import {
  AuthSettingsWriteScope,
  isManagedSettingPath,
  DEFAULT_SERVER_SETTINGS,
  MAX_SIDEBAR_AUTO_SETTLE_AFTER_DAYS,
  MIN_SIDEBAR_AUTO_SETTLE_AFTER_DAYS,
  type ServerSettingsPatch,
} from "@t3tools/contracts";
import {
  filterSharedServerPatch,
  findSharedSettingsMismatches,
  pickSharedServerSettings,
  supportsSharedSettingsSync,
} from "@t3tools/client-runtime/state/shared-settings";
import { useMobileInterfaceTranslator } from "../../localization/useMobileInterfaceTranslator";

const AUTO_SETTLE_DEFAULT_DAYS = DEFAULT_SERVER_SETTINGS.sidebarAutoSettleAfterDays ?? 3;

/**
 * Auto-settlement is a user preference that every server has to hold. Mobile
 * has no primary environment, so the first eligible sync target provides the
 * reference value. Edits fan out to every eligible target, and a mismatch row
 * lets the user push the reference out.
 */
export function AutoSettleSettingsRows() {
  const gt = useGT();
  const translator = useMobileInterfaceTranslator();
  const { environments } = useEnvironments();
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, {
    label: "server settings update",
    reportFailure: true,
  });

  const syncTargets = environments.filter(supportsSharedSettingsSync);
  const writable = useEnvironmentsWithScope(syncTargets, AuthSettingsWriteScope);
  const reference = syncTargets[0] ?? null;
  const referenceSettings = reference?.serverConfig?.settings ?? null;

  const [daysDraft, setDaysDraft] = useState<string | null>(null);

  if (reference === null || referenceSettings === null) {
    return null;
  }

  const disabledFor = (key: string) =>
    syncTargets.some(
      (env) =>
        !writable.has(env.environmentId) ||
        isManagedSettingPath(env.serverConfig?.managedPolicy, key),
    );
  const writeToAll = (patch: ServerSettingsPatch) => {
    if (
      Object.keys(patch).some(disabledFor) ||
      syncTargets.some((env) => !readEnvironmentScope(env.environmentId, AuthSettingsWriteScope))
    )
      return;
    for (const environment of syncTargets) {
      void updateSettings({ environmentId: environment.environmentId, input: { patch } });
    }
  };

  const reset = (key: "sidebarAutoSettleOnMerge" | "sidebarAutoSettleAfterDays", label: string) =>
    syncTargets.some((env) => env.serverConfig?.settings[key] !== DEFAULT_SERVER_SETTINGS[key]) ? (
      <SettingReset
        label={label}
        disabled={disabledFor(key)}
        scope={{
          id: JSON.stringify(syncTargets.map((t) => t.environmentId)),
          environment: syncTargets.map((t) => t.label).join(", "),
        }}
        onReset={() => writeToAll({ [key]: DEFAULT_SERVER_SETTINGS[key] })}
      />
    ) : null;
  const mismatches = findSharedSettingsMismatches({
    primaryEnvironmentId: reference.environmentId,
    primarySettings: referenceSettings,
    primaryCapabilities: reference.serverConfig?.environment.capabilities,
    environments: environments.map((environment) => ({
      environmentId: environment.environmentId,
      label: environment.label,
      syncEligible: supportsSharedSettingsSync(environment),
      settings: environment.serverConfig?.settings ?? null,
      capabilities: environment.serverConfig?.environment.capabilities,
    })),
  });

  const afterDays = referenceSettings.sidebarAutoSettleAfterDays;
  const commitDays = () => {
    const draft = (daysDraft ?? "").trim();
    setDaysDraft(null);
    // Whole-string check so "3.5" and "3days" are rejected instead of
    // silently becoming 3 on every eligible sync target.
    const parsed = /^\d+$/.test(draft) ? Number(draft) : Number.NaN;
    if (
      Number.isInteger(parsed) &&
      parsed >= MIN_SIDEBAR_AUTO_SETTLE_AFTER_DAYS &&
      parsed <= MAX_SIDEBAR_AUTO_SETTLE_AFTER_DAYS &&
      parsed !== afterDays
    ) {
      writeToAll({ sidebarAutoSettleAfterDays: parsed });
    }
  };

  return (
    <>
      <SettingsSwitchRow
        icon="arrow.triangle.branch"
        label={translator.message("mobile.settings.autoSettleMergedThreads")}
        disabled={disabledFor("sidebarAutoSettleOnMerge")}
        value={referenceSettings.sidebarAutoSettleOnMerge}
        onValueChange={(value) => writeToAll({ sidebarAutoSettleOnMerge: value })}
      />
      {reset(
        "sidebarAutoSettleOnMerge",
        translator.message("mobile.settings.autoSettleMergedThreads"),
      )}

      <SettingsSwitchRow
        icon="clock"
        label={translator.message("settings.application.title.autoSettleInactive")}
        subtitle={
          afterDays === null ? undefined : gt`After ${{ days: afterDays }} days without activity`
        }
        disabled={disabledFor("sidebarAutoSettleAfterDays")}
        value={afterDays !== null}
        onValueChange={(value) =>
          writeToAll({ sidebarAutoSettleAfterDays: value ? AUTO_SETTLE_DEFAULT_DAYS : null })
        }
      />
      {reset(
        "sidebarAutoSettleAfterDays",
        translator.message("settings.application.title.autoSettleInactive"),
      )}

      {afterDays !== null ? (
        <View className="flex-row items-center gap-4 border-t border-border-subtle p-4">
          <Text className="flex-1 text-lg text-foreground">
            {translator.message("mobile.ui.daysBeforeAutoSettle")}
          </Text>
          <TextInput
            className="min-h-10 w-20 rounded-xl px-3 py-2 text-center text-base"
            keyboardType="number-pad"
            returnKeyType="done"
            editable={!disabledFor("sidebarAutoSettleAfterDays")}
            value={daysDraft ?? String(afterDays)}
            onChangeText={setDaysDraft}
            onBlur={commitDays}
            onSubmitEditing={commitDays}
            accessibilityLabel={translator.message("mobile.ui.daysBeforeAutoSettle")}
          />
        </View>
      ) : null}
      {mismatches.length > 0 ? (
        <View className="flex-row items-center gap-4 border-t border-border-subtle p-4">
          <View className="min-w-0 flex-1">
            <Text className="text-lg text-foreground">
              {translator.message("mobile.ui.settingsDiffer")}
            </Text>
            <Text className="text-sm text-foreground-muted">
              {mismatches.map((mismatch) => mismatch.label).join(", ")}
            </Text>
          </View>
          <Pressable
            accessibilityRole="button"
            disabled={Object.keys(pickSharedServerSettings(referenceSettings)).some(disabledFor)}
            onPress={() => {
              const patch = pickSharedServerSettings(referenceSettings);
              for (const mismatch of mismatches) {
                const target = environments.find(
                  (candidate) => candidate.environmentId === mismatch.environmentId,
                );
                void updateSettings({
                  environmentId: mismatch.environmentId,
                  input: {
                    patch: filterSharedServerPatch(
                      patch,
                      target?.serverConfig?.settings,
                      referenceSettings,
                    ),
                  },
                });
              }
            }}
            className="rounded-full bg-subtle px-4 py-2 active:opacity-70"
          >
            <Text className="text-base font-t3-medium text-foreground">
              {translator.message("mobile.ui.applyToAll")}
            </Text>
          </Pressable>
        </View>
      ) : null}
    </>
  );
}
