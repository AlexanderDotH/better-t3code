import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  AGENT_APP_DOCUMENT_MAX_CHARS,
  type AgentAppId,
  type EnvironmentId,
  type ThreadId,
} from "@t3tools/contracts";
import { resolveAgentAppSaveTarget, type AgentAppBlock } from "@t3tools/shared/agentUi";
import { agentAppPermissionText } from "@t3tools/shared/agentAppPermissionsCopy";
import { AGENT_UI_ARCHIVE_VERSION, agentAppModelNames } from "@t3tools/shared/agentUiTools";
import { useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { agentAppsAtom, agentAppsEnvironment, agentAppsListedAtom } from "../../state/agentApps";
import { useProjects, useThreadShell } from "../../state/entities";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { AgentAppPermissionList } from "./AgentAppPermissions";
import { agentAppApprovalChanges, agentAppErrorText } from "./agentApps.logic";
import type { AgentAppRouteParams } from "./AgentAppRouteScreen";

const dismissedBlocks = new Set<string>();

/** Under a finished `openui-app` block: asks to save it, or to update the app it came from. */
export function AgentAppSaveBar(props: {
  readonly block: AgentAppBlock;
  readonly messageId: string;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}) {
  const { block, environmentId, threadId } = props;
  const gt = useGT();
  const m = useMessages();
  const { monoFontFamily } = useAppearancePreferences();
  const navigation = useNavigation<
    NativeStackNavigationProp<{
      SettingsAgentApp: AgentAppRouteParams;
      SettingsAgentAppManage: AgentAppRouteParams;
    }>
  >();
  const dismissKey = `${environmentId}:${threadId}:${props.messageId}:${block.name}`;
  const [dismissed, setDismissed] = useState(() => dismissedBlocks.has(dismissKey));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedId, setSavedId] = useState<AgentAppId | null>(null);
  const savedNow = savedId !== null;
  const config = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const canSave = useAtomValue(agentAppsEnvironment.save.permissionAtom(environmentId));
  const apps = useAtomValue(agentAppsAtom);
  const thread = useThreadShell(scopeThreadRef(environmentId, threadId));
  const listed = useAtomValue(agentAppsListedAtom(environmentId));
  const projects = useProjects();
  const save = useAtomCommand(agentAppsEnvironment.save, { reportFailure: false });

  if (dismissed) return null;

  const unavailable =
    config === null
      ? gt`Connect to this environment to save the app.`
      : config.environment.capabilities.agentAppsVersion === undefined
        ? gt`Update T3 Code on this environment to save apps.`
        : !canSave
          ? gt`Your session on this environment cannot save apps.`
          : block.document.length > AGENT_APP_DOCUMENT_MAX_CHARS
            ? gt`This app is too large to save. Ask the agent for a smaller version.`
            : block.agents && config.environment.capabilities.agentAppsVersion < 3
              ? gt`Update T3 Code on this environment to save apps that start agents.`
              : block.permissions.length > 0 &&
                  config.environment.capabilities.agentAppsVersion < AGENT_UI_ARCHIVE_VERSION
                ? gt`Update T3 Code on this environment to save apps.`
                : null;
  const { app: existing, status } = resolveAgentAppSaveTarget(
    apps.filter((entry) => entry.environmentId === environmentId).map((entry) => entry.app),
    block,
    threadId,
    savedId ?? thread?.editedAppId ?? null,
  );
  const targetIssue = !listed
    ? gt`The saved apps list is unavailable.`
    : status === "missing"
      ? gt`This app was deleted.`
      : status === "ambiguous"
        ? gt`Several saved apps have this name. Open the app you want to update and choose Edit in chat.`
        : null;
  const agentProjectId = existing?.agentProjectId ?? thread?.projectId ?? null;
  const agentProject =
    projects.find(
      (project) => project.environmentId === environmentId && project.id === agentProjectId,
    )?.title ?? null;
  const changes = existing ? agentAppApprovalChanges(existing, block) : null;
  const missingCredentials = existing?.credentialStatus.some((status) => !status.set) ?? false;

  const submit = async () => {
    setBusy(true);
    setError(null);
    const result = await save({
      environmentId,
      input: {
        ...(existing ? { id: existing.id } : {}),
        name: block.name,
        description: block.description,
        document: block.document,
        hosts: [...block.hosts],
        credentials: block.credentials.map(({ name, label }) => ({ name, label })),
        ...(existing ? {} : { sourceThreadId: threadId }),
        // Sent every time: an omitted value would keep what the saved app had.
        agents: block.agents,
        permissions: [...block.permissions],
      },
    });
    setBusy(false);
    if (result._tag === "Failure") {
      setError(agentAppErrorText(squashAtomCommandFailure(result), m));
      return;
    }
    setSavedId(result.value.id);
  };

  const open = (manage: boolean) => {
    if (!existing) return;
    navigation.navigate(manage ? "SettingsAgentAppManage" : "SettingsAgentApp", {
      environmentId,
      appId: existing.id,
    });
  };

  // Everything an update would newly allow, or else how its approvals differ.
  const changeNotices: string[] = [];
  if (changes && !savedNow) {
    if (changes.addedPermissions.length > 0) {
      const added = changes.addedPermissions.map(
        (permission) => agentAppPermissionText(permission, m).title,
      );
      changeNotices.push(
        gt`This version newly asks for permission: ${{ permissions: added.join(", ") }}. Updating allows it.`,
      );
    }
    if (changes.agentsAdded) {
      changeNotices.push(gt`This version asks to start AI agents. Updating allows it.`);
    }
    if (changes.addedHosts.length > 0) {
      changeNotices.push(
        gt`This version adds hosts: ${{ hosts: changes.addedHosts.join(", ") }}. Updating allows requests to them.`,
      );
    }
    if (changeNotices.length > 0) {
      // Removals and renamed credentials allow nothing new.
    } else if (changes.removedHosts.length > 0) {
      changeNotices.push(
        gt`This version no longer contacts ${{ hosts: changes.removedHosts.join(", ") }}.`,
      );
    } else if (changes.credentialsChanged) {
      changeNotices.push(gt`This version asks for different credentials.`);
    }
  }

  return (
    <View
      accessibilityLabel={gt`Save as app`}
      className="gap-2.5 rounded-lg border border-border px-3 py-2.5"
    >
      <Text className="text-sm font-t3-medium text-foreground">
        {existing
          ? savedNow
            ? gt`Saved as ${{ name: existing.name }}`
            : gt`Update ${{ name: existing.name }} with this version?`
          : (targetIssue ?? gt`Save ${{ name: block.name }} as an app?`)}
      </Text>
      <View className="gap-1.5">
        <Text className="text-xs text-foreground-muted">
          {block.hosts.length > 0
            ? gt`It may send requests, with your credentials, only to:`
            : gt`It cannot send requests to any website.`}
        </Text>
        {block.hosts.length > 0 ? (
          <View className="flex-row flex-wrap gap-1.5" accessibilityLabel={gt`Allowed hosts`}>
            {block.hosts.map((hostName) => (
              <View
                key={hostName}
                className="flex-row items-center gap-1.5 rounded-md border border-border px-2 py-0.5"
              >
                <SymbolView
                  name="globe"
                  size={13}
                  tintColorClassName="accent-icon-muted"
                  type="monochrome"
                />
                <Text
                  className="text-sm font-t3-medium text-foreground"
                  style={{ fontFamily: monoFontFamily }}
                >
                  {hostName}
                </Text>
              </View>
            ))}
          </View>
        ) : null}
      </View>
      {block.credentials.length > 0 ? (
        <View className="gap-1">
          <Text className="text-xs text-foreground-muted">
            {gt`Credentials it asks for, stored on the environment:`}
          </Text>
          {block.credentials.map((credential) => (
            <View key={credential.name} className="flex-row items-center gap-1.5">
              <SymbolView
                name="lock"
                size={13}
                tintColorClassName="accent-icon-muted"
                type="monochrome"
              />
              <Text className="text-xs text-foreground" style={{ fontFamily: monoFontFamily }}>
                {credential.name}
              </Text>
              {credential.label !== credential.name ? (
                <Text className="text-sm text-foreground-muted">{credential.label}</Text>
              ) : null}
            </View>
          ))}
        </View>
      ) : null}
      {block.agents ? (
        <View className="flex-row items-start gap-1.5">
          <SymbolView
            name="robot"
            size={13}
            tintColorClassName="accent-icon-muted"
            type="monochrome"
          />
          <Text className="flex-1 text-xs text-foreground">
            {agentProject
              ? gt`May run background jobs with web search using the model from ${{ project: agentProject }}.`
              : gt`May run background jobs with web search. Choose the project in Manage.`}
          </Text>
        </View>
      ) : null}
      {block.permissions.length > 0 ? (
        <AgentAppPermissionList
          permissions={block.permissions}
          added={changes && !savedNow ? changes.addedPermissions : []}
          models={agentAppModelNames(block.document, existing?.agentModel)}
        />
      ) : null}
      {changeNotices.map((changeNotice) => (
        <View key={changeNotice} className="flex-row items-start gap-1.5">
          <SymbolView
            name="exclamationmark.triangle"
            size={13}
            tintColorClassName="accent-warning-foreground"
            type="monochrome"
          />
          <Text className="flex-1 text-xs text-warning-foreground">{changeNotice}</Text>
        </View>
      ))}
      {unavailable ? <Text className="text-xs text-foreground-muted">{unavailable}</Text> : null}
      {error ? (
        <Text accessibilityLiveRegion="polite" className="text-xs text-danger-foreground">
          {error}
        </Text>
      ) : null}
      <View className="flex-row flex-wrap items-center gap-2">
        {existing ? (
          <>
            <Button
              label={gt({ context: "verb, opens a saved app" })`Open`}
              tone="secondary"
              size="compact"
              onPress={() => open(false)}
            />
            {missingCredentials ? (
              <Button
                label={gt`Add credentials`}
                tone="secondary"
                size="compact"
                onPress={() => open(true)}
              />
            ) : null}
            {savedNow ? null : (
              <Button
                label={gt({ context: "verb, replaces a saved app" })`Update`}
                size="compact"
                loading={busy}
                disabled={busy || unavailable !== null || targetIssue !== null}
                onPress={() => void submit()}
              />
            )}
          </>
        ) : (
          <Button
            label={gt({ context: "verb, saves an app" })`Save`}
            size="compact"
            loading={busy}
            disabled={busy || unavailable !== null || targetIssue !== null}
            onPress={() => void submit()}
          />
        )}
        {savedNow ? null : (
          <Button
            label={gt`Not now`}
            tone="text"
            size="compact"
            onPress={() => {
              dismissedBlocks.add(dismissKey);
              setDismissed(true);
            }}
          />
        )}
      </View>
    </View>
  );
}
