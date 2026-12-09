import {
  groupHostAccounts,
  nextHostAccountChoices,
  readHostCredentialSettings,
  type SourceControlDefinition,
} from "@t3tools/client-runtime/source-control-clients";
import type { SourceControlProviderAuth } from "@t3tools/contracts";
import { useRef, useState } from "react";
import { View } from "react-native";

import { AppText } from "../../../components/ui/AppText";
import { ListChoiceRow } from "../../../components/ui/ListChoiceRow";
import { useMobileInterfaceTranslator } from "../../../localization/useMobileInterfaceTranslator";
import { serverEnvironment } from "../../../state/server";
import { useAtomCommand } from "../../../state/use-atom-command";
import type { SettingsTarget } from "../settings-environment-filter";
import { SettingsSection } from "./SettingsSection";
import { SettingsSwitchRow } from "./SettingsSwitchRow";

export function SourceControlCredentialsSection(props: {
  readonly environment: SettingsTarget;
  readonly definition: SourceControlDefinition;
  readonly accounts: SourceControlProviderAuth["accounts"];
  readonly disabled: boolean;
  readonly onSaved: () => void;
}) {
  const translator = useMobileInterfaceTranslator();
  const credentials = readHostCredentialSettings(
    props.environment.serverConfig.settings,
    props.definition.kind,
  );
  const groups = groupHostAccounts(props.accounts ?? []);
  const hosts = [
    ...new Set([
      ...Object.keys(credentials.hosts),
      ...Object.keys(credentials.tokens),
      ...groups.map((group) => group.host),
    ]),
  ];
  const update = useAtomCommand(serverEnvironment.updateSettings, {
    label: "save source control account choice",
  });
  const inFlight = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(false);
  const disabled = props.disabled || pending;
  async function save(
    host: string,
    change: { readonly enabled?: boolean; readonly account?: string | null },
  ) {
    if (disabled || inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    try {
      const result = await update({
        environmentId: props.environment.environmentId,
        input: {
          patch: {
            sourceControlHosts: {
              [props.definition.kind]: {
                hosts: nextHostAccountChoices(credentials.hosts, host, change),
              },
            },
          },
        },
      });
      setError(result._tag !== "Success");
      if (result._tag === "Success") props.onSaved();
    } catch {
      setError(true);
    }
    setPending(false);
    inFlight.current = false;
  }
  if (!props.definition.credentials || hosts.length === 0) return null;
  return (
    <SettingsSection title={translator.message("mobile.access.sourceCredentials")}>
      {hosts.map((host) => {
        const group = groups.find((entry) => entry.host === host);
        const chosen = credentials.hosts[host];
        const enabled = chosen?.enabled !== false;
        return (
          <View key={host}>
            <SettingsSwitchRow
              icon="globe"
              label={host}
              value={enabled}
              disabled={disabled}
              onValueChange={(enabled) => void save(host, { enabled })}
            />
            {(group?.selectable.length ?? 0) > 0 || chosen?.account !== undefined ? (
              <>
                <ListChoiceRow
                  label={translator.message("mobile.access.activeCliAccount")}
                  selected={chosen?.account === undefined}
                  disabled={disabled || !enabled}
                  onPress={() => void save(host, { account: null })}
                />
                {group?.selectable.map((account) => (
                  <ListChoiceRow
                    key={account}
                    label={account}
                    selected={chosen?.account === account}
                    disabled={disabled || !enabled}
                    onPress={() => void save(host, { account })}
                  />
                ))}
                {chosen?.account && !group?.selectable.includes(chosen.account) ? (
                  <AppText className="p-4 text-foreground-muted">
                    {translator.message("mobile.access.staleAccount")}
                  </AppText>
                ) : null}
              </>
            ) : null}
            {group?.environmentVariable ? (
              <AppText className="p-4 text-foreground-muted">
                {translator.message("mobile.access.accountOverride", {
                  variable: group.environmentVariable,
                })}
              </AppText>
            ) : null}
          </View>
        );
      })}
      {error ? (
        <AppText accessibilityRole="alert" className="p-4 text-danger-foreground">
          {translator.message("mobile.access.mutationFailed")}
        </AppText>
      ) : null}
    </SettingsSection>
  );
}
