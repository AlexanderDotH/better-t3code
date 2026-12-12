import { useAtomValue } from "@effect/atom-react";
import { isAtomCommandInterrupted, settlePromise } from "@t3tools/client-runtime/state/runtime";
import {
  AuthOrchestrationReadScope,
  AuthProvidersManageScope,
  AuthSettingsWriteScope,
  disallowedProviderMessage,
  isManagedDriverAllowed,
  ProviderDriverKind,
  type EnvironmentId,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useState } from "react";

import { useEnvironmentSettings } from "../../hooks/useSettings";
import { useManagedPolicy } from "../../state/managedPolicy";
import { serverEnvironment } from "../../state/server";
import { readEnvironmentScope, useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { ManagedControl } from "../ManagedPolicy";
import { Switch } from "../ui/switch";
import { toastManager } from "../ui/toast";
import { BetterT3SettingsSubgroup } from "./BetterT3SettingsSubgroup";
import { SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

/** The login it reads lives in the macOS Keychain, so other platforms have no row. */
export function CursorAccountUsageSettings({
  environmentId,
}: {
  readonly environmentId: EnvironmentId;
}) {
  const gt = useGT();
  const searchableSetting = useSearchableSetting();
  const settings = useEnvironmentSettings(environmentId);
  const managedPolicy = useManagedPolicy(environmentId);
  const canWriteSettings = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const canManageProviders = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, {
    label: "update Cursor account usage",
  });
  const refreshProviders = useAtomCommand(serverEnvironment.refreshProviders, {
    reportFailure: false,
  });
  const available = useAtomValue(
    serverEnvironment.configValueAtom(environmentId),
    (config) => config?.environment.platform?.os === "darwin",
  );
  const [saving, setSaving] = useState(false);
  if (!available) return null;

  const managedReason = isManagedDriverAllowed(managedPolicy, ProviderDriverKind.make("cursor"))
    ? undefined
    : disallowedProviderMessage(managedPolicy?.organization, "Cursor");
  const disabled =
    !canWriteSettings || !canManageProviders || saving || managedReason !== undefined;

  const save = async (enabled: boolean) => {
    if (
      disabled ||
      !readEnvironmentScope(environmentId, AuthSettingsWriteScope) ||
      !readEnvironmentScope(environmentId, AuthProvidersManageScope)
    )
      return;
    setSaving(true);
    const settled = await settlePromise(async () => {
      const result = await updateSettings({
        environmentId,
        input: { patch: { cursorKeychainUsageEnabled: enabled } },
      });
      if (
        result._tag === "Success" &&
        readEnvironmentScope(environmentId, AuthOrchestrationReadScope)
      )
        await refreshProviders({ environmentId, input: {} });
      return result;
    });
    setSaving(false);
    const result = settled._tag === "Success" ? settled.value : settled;
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      toastManager.add({
        type: "error",
        title: gt`Cursor account usage`,
        description: gt`The settings update failed.`,
      });
    }
  };

  return (
    <BetterT3SettingsSubgroup groupId="usage-accounts" hideTitle>
      <SettingsRow
        {...searchableSetting("cursor-keychain-usage")}
        description={gt`When usage access is enabled, use an already accessible legacy Cursor CLI login as a fallback to show account history and limits. Password dialogs are never opened.`}
        control={
          <ManagedControl reason={managedReason}>
            <Switch
              aria-label={gt`Cursor account usage`}
              checked={settings.cursorKeychainUsageEnabled}
              disabled={disabled}
              onCheckedChange={(enabled) => void save(enabled)}
            />
          </ManagedControl>
        }
      />
    </BetterT3SettingsSubgroup>
  );
}
