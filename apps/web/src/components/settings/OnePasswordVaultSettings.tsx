import { useAtomValue } from "@effect/atom-react";
import {
  onePasswordVaultStatusView,
  parseOnePasswordAccountDraft,
} from "@t3tools/client-runtime/one-password-vault";
import type {
  EnvironmentId,
  OnePasswordVaultAccountSetting,
  OnePasswordVaultStatus,
} from "@t3tools/contracts";
import { useState } from "react";

import { useInterfaceTranslator } from "~/hooks/useInterfaceTranslator";
import { useEnvironmentSettings, useUpdateEnvironmentSettings } from "~/hooks/useSettings";
import { onePasswordVaultEnvironment } from "~/state/onePasswordVault";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { OnePasswordVaultBrowser } from "../onePassword/OnePasswordVaultBrowser";
import { useOnePasswordVaultReload } from "../onePassword/useOnePasswordVaultReload";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Switch } from "../ui/switch";
import { SettingsRow } from "./settingsLayout";
import { searchableSetting } from "./settingsSearch";

export function OnePasswordVaultSettings({
  environmentId,
}: {
  readonly environmentId: EnvironmentId;
}) {
  const translate = useInterfaceTranslator().message;
  const supported = useAtomValue(
    serverEnvironment.configValueAtom(environmentId),
    (config) => config?.onePasswordVault === true,
  );
  const canManage = useAtomValue(onePasswordVaultEnvironment.reload.permissionAtom(environmentId));
  const settings = useEnvironmentSettings(environmentId, (all) => all.onePasswordVault);
  const updateSettings = useUpdateEnvironmentSettings(environmentId);
  const statusQuery = useEnvironmentQuery(
    supported && canManage
      ? onePasswordVaultEnvironment.status({ environmentId, input: {} })
      : null,
  );
  const status = statusQuery.data;
  const targetId = searchableSetting("one-password-vault").id;
  if (!supported) {
    return (
      <SettingsRow
        id={targetId}
        title={translate("onePasswordVault.title")}
        description={translate("onePasswordVault.unavailable")}
      />
    );
  }
  return (
    <>
      <SettingsRow
        id={targetId}
        title={translate("onePasswordVault.enable.label")}
        description={translate("onePasswordVault.enable.description")}
        status={canManage ? null : translate("onePasswordVault.readOnly")}
        control={
          <Switch
            checked={settings.enabled}
            disabled={!canManage}
            aria-label={translate("onePasswordVault.enable.label")}
            onCheckedChange={(enabled) =>
              updateSettings({ onePasswordVault: { enabled: Boolean(enabled) } })
            }
          />
        }
      />
      <AccountRow
        account={settings.account}
        disabled={!canManage}
        onSave={(account) => updateSettings({ onePasswordVault: { account } })}
      />
      {settings.enabled && status !== null ? (
        <StatusRow environmentId={environmentId} status={status} />
      ) : null}
      <SettingsRow
        title={translate("onePasswordVault.agentAccess.label")}
        description={translate("onePasswordVault.agentAccess.description")}
        control={
          <Switch
            checked={settings.agentAccess}
            disabled={!canManage || !settings.enabled}
            aria-label={translate("onePasswordVault.agentAccess.label")}
            onCheckedChange={(agentAccess) =>
              updateSettings({ onePasswordVault: { agentAccess: Boolean(agentAccess) } })
            }
          />
        }
      />
      {/* The status row above covers every state without items, so the window waits for them. */}
      {settings.enabled && status?.state === "ready" ? (
        <div
          role="region"
          aria-label={translate("onePasswordVault.browser.title")}
          className="h-144 overflow-hidden rounded-b-xl"
        >
          <OnePasswordVaultBrowser environmentId={environmentId} />
        </div>
      ) : null}
    </>
  );
}

function AccountRow(props: {
  readonly account: OnePasswordVaultAccountSetting;
  readonly disabled: boolean;
  readonly onSave: (account: OnePasswordVaultAccountSetting) => void;
}) {
  const translate = useInterfaceTranslator().message;
  // Settings arrive back from the server after a save, so the draft stays until then and after.
  const [draft, setDraft] = useState<string | null>(null);
  const value = draft ?? props.account;
  const parsed = parseOnePasswordAccountDraft(value);
  const save = () => {
    if (parsed !== null && parsed !== props.account) props.onSave(parsed);
  };
  return (
    <SettingsRow
      title={translate("onePasswordVault.account.label")}
      description={translate("onePasswordVault.account.description")}
      status={
        parsed === null ? (
          <span className="text-destructive-foreground">
            {translate("onePasswordVault.account.invalid")}
          </span>
        ) : null
      }
      control={
        <form
          className="flex w-full items-center gap-2 @min-[32rem]/settings-row:w-auto"
          onSubmit={(event) => {
            event.preventDefault();
            save();
          }}
        >
          <Input
            className="min-w-0 flex-1 @min-[32rem]/settings-row:w-56"
            size="sm"
            value={value}
            disabled={props.disabled}
            placeholder={translate("onePasswordVault.account.placeholder")}
            aria-label={translate("onePasswordVault.account.label")}
            aria-invalid={parsed === null ? true : undefined}
            autoComplete="off"
            spellCheck={false}
            onChange={(event) => setDraft(event.currentTarget.value)}
          />
          <Button
            type="submit"
            size="xs"
            variant="outline"
            disabled={props.disabled || parsed === null || parsed === props.account}
          >
            {translate("onePasswordVault.account.save")}
          </Button>
        </form>
      }
    />
  );
}

function StatusRow(props: {
  readonly environmentId: EnvironmentId;
  readonly status: OnePasswordVaultStatus;
}) {
  const translator = useInterfaceTranslator();
  const reload = useOnePasswordVaultReload(props.environmentId);
  const view = onePasswordVaultStatusView(props.status, translator);
  return (
    <SettingsRow
      title={view.title}
      description={
        reload.startFailed ? translator.message("onePasswordVault.reloadFailed") : view.detail
      }
      control={
        view.action === null ? null : (
          <Button
            size="xs"
            variant="outline"
            disabled={view.busy || reload.starting}
            onClick={() => void reload.start()}
          >
            {translator.message(
              view.action === "load" ? "onePasswordVault.load" : "onePasswordVault.reload",
            )}
          </Button>
        )
      }
    />
  );
}
