import { useAtomValue } from "@effect/atom-react";
import {
  buildToolsBoard,
  toolsBoardBlockMessage,
  toolsBoardDrop,
  toolsBoardDuplicate,
  toolsBoardRemoveServer,
  toolsBoardSetTarget,
  type ToolsBoardAction,
  type ToolsBoardCard,
  type ToolsBoardLane,
} from "@t3tools/client-runtime/tools-board";
import {
  supportsSkillSharing,
  type EnvironmentId,
  type SkillDescriptor,
  type ProviderInstanceId,
} from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Alert, View } from "react-native";

import { AppText } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { ListActionRow } from "../../../components/ui/ListActionRow";
import { ListRow } from "../../../components/ui/ListRow";
import { SegmentedControl } from "../../../components/ui/SegmentedControl";
import { Sheet } from "../../../components/ui/Sheet";
import { SheetScrollView } from "../../../components/ui/SheetScrollView";
import { agentSettingsEnvironment } from "../../../state/agent-settings";
import { useEnvironmentServerConfig } from "../../../state/entities";
import { useEnvironmentQuery } from "../../../state/query";
import { serverEnvironment } from "../../../state/server";
import { SettingsSection } from "../components/SettingsSection";
import { skillMutationTarget } from "../environment-agent-settings";
import { ManagementError, ManagementToggle } from "../mcp/ManagementFields";
import { ManagementSheet } from "../mcp/ManagementSheet";
import { McpRuntimePanel } from "../mcp/McpRuntimePanel";
import { McpServerEditor } from "../mcp/McpServerEditor";
import { useManagementCommand, useManagementTask } from "../mcp/useManagementCommand";
import { SkillEditor } from "../skills/SkillEditor";

type BoardPage =
  | { kind: "board"; selection?: { laneId: string; cardId: string } }
  | { kind: "runtime" }
  | { kind: "server"; server: Extract<ToolsBoardCard, { kind: "server" }> | null }
  | { kind: "skill"; skill: SkillDescriptor | null };

type BoardTab = "mcp" | "skills";

export function ToolsBoardEntry({
  environmentId,
  initialTab,
  status,
}: {
  readonly environmentId: EnvironmentId | null;
  readonly initialTab: BoardTab;
  readonly status: string | null;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const config = useEnvironmentServerConfig(environmentId);
  const supported = (config?.environment.capabilities.toolsBoardVersion ?? 0) >= 1;
  return (
    <>
      <ListRow
        label={initialTab === "mcp" ? gt`MCP servers` : gt`Skills`}
        disabled={!supported}
        description={
          supported || !environmentId
            ? (status ?? undefined)
            : gt`Update the server to manage providers.`
        }
        icon="wrench.and.screwdriver"
        onPress={() => setOpen(true)}
      />
      {open && supported && environmentId ? (
        <ToolsBoard
          environmentId={environmentId}
          initialTab={initialTab}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}

function useLaneLabel() {
  const gt = useGT();
  return (lane: ToolsBoardLane) =>
    lane.provider?.displayName ||
    lane.provider?.instanceId ||
    (lane.id === "all" ? gt`All providers` : lane.id === "disabled" ? gt`Disabled` : gt`T3 only`);
}

function ToolsBoard({
  initialTab,
  environmentId,
  onClose,
}: {
  readonly initialTab: BoardTab;
  readonly environmentId: EnvironmentId;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const laneLabel = useLaneLabel();
  const config = useEnvironmentServerConfig(environmentId);
  const [tab, setTab] = useState<BoardTab>(initialTab);
  const [page, setPage] = useState<BoardPage>({ kind: "board" });
  const [notice, setNotice] = useState<string | null>(null);
  const canManageServers = useAtomValue(
    serverEnvironment.adoptMcpServer.permissionAtom(environmentId),
  );
  const canCreateSkill = useAtomValue(
    agentSettingsEnvironment.skills.create.permissionAtom(environmentId),
  );
  const agentServers = useEnvironmentQuery(
    tab === "mcp" && canManageServers
      ? serverEnvironment.agentMcpServers({ environmentId, input: {} })
      : null,
  );
  const skills = useEnvironmentQuery(
    tab === "skills"
      ? agentSettingsEnvironment.skills.listQuery({
          environmentId,
          input: { includeSharing: true, forceReload: true },
        })
      : null,
  );
  const query = tab === "mcp" ? agentServers : skills;
  const lanes = config
    ? buildToolsBoard({
        tab,
        version: config.environment.capabilities.toolsBoardVersion ?? 1,
        settings: config.settings,
        providers: config.providers,
        agentServers: agentServers.data?.servers ?? [],
        skills: skills.data?.skills ?? [],
      })
    : [];
  const providers = lanes.flatMap((lane) => (lane.provider ? [lane.provider] : []));
  const selection = page.kind === "board" ? page.selection : undefined;
  const lane = lanes.find((item) => item.id === selection?.laneId);
  const card = lane?.cards.find((item) => item.id === selection?.cardId);
  const back = () => setPage({ kind: "board" });
  const saved = (message?: string) => {
    back();
    setNotice(message ?? (tab === "mcp" ? gt`Changes apply to new sessions.` : null));
    query.refresh();
  };
  const title =
    page.kind === "server"
      ? page.server
        ? gt`Edit server`
        : gt`Add server`
      : page.kind === "skill"
        ? page.skill
          ? gt`Edit skill`
          : gt`Add skill`
        : page.kind === "runtime"
          ? gt`Live status`
          : gt`MCP servers and skills`;

  return (
    <ManagementSheet
      title={title}
      onClose={onClose}
      onBack={page.kind === "board" ? undefined : back}
    >
      {page.kind === "server" ? (
        <McpServerEditor
          environmentId={environmentId}
          server={page.server}
          existingNames={Object.keys(config?.settings.mcpServers ?? {})}
          providers={providers}
          onSaved={saved}
        />
      ) : page.kind === "skill" ? (
        <SkillEditor environmentId={environmentId} skill={page.skill} onSaved={saved} />
      ) : page.kind === "runtime" ? (
        <McpRuntimePanel environmentId={environmentId} providers={providers} />
      ) : (
        <>
          <SegmentedControl
            role="tab"
            selected={tab}
            options={[
              { value: "mcp", label: gt`MCP servers` },
              { value: "skills", label: gt`Skills` },
            ]}
            onSelect={(value) => {
              setTab(value);
              setNotice(null);
              back();
            }}
          />
          <View className="flex-row flex-wrap gap-2">
            {tab === "mcp" ? (
              <>
                <Button
                  label={gt`Add server`}
                  icon="plus"
                  disabled={!canManageServers || !config}
                  onPress={() => setPage({ kind: "server", server: null })}
                />
                {(config?.environment.capabilities.mcpWorkspaceVersion ?? 0) >= 1 ? (
                  <Button label={gt`Live status`} onPress={() => setPage({ kind: "runtime" })} />
                ) : null}
              </>
            ) : (
              <Button
                label={gt`Add skill`}
                icon="plus"
                disabled={!canCreateSkill || !config}
                onPress={() => setPage({ kind: "skill", skill: null })}
              />
            )}
            <Button
              label={gt`Refresh`}
              tone="text"
              disabled={tab === "mcp" && !canManageServers}
              loading={query.isPending}
              onPress={query.refresh}
            />
          </View>
          {notice ? <AppText className="text-sm text-foreground-muted">{notice}</AppText> : null}
          <ManagementError message={query.error} />
          {lanes.map((section) => (
            <SettingsSection
              key={section.id}
              title={laneLabel(section)}
              trailing={
                <AppText textRole="footnote" className="text-foreground-muted">
                  {section.cards.length}
                </AppText>
              }
            >
              {section.cards.length ? (
                section.cards.map((item) => (
                  <ListRow
                    key={item.id}
                    label={item.kind === "skill" ? item.skill.displayName || item.name : item.name}
                    description={
                      item.blocked
                        ? toolsBoardBlockMessage(item.blocked, resolve)
                        : item.kind === "file"
                          ? item.source.file
                          : item.kind === "legacy"
                            ? gt`Legacy server`
                            : item.kind === "skill"
                              ? item.skill.shortDescription || item.skill.name
                              : item.config.transport.type
                    }
                    detail={
                      (item.kind === "server" && !item.config.enabled) ||
                      (item.kind === "skill" && !item.skill.enabled)
                        ? gt`Disabled`
                        : undefined
                    }
                    disabled={item.kind === "file" && item.covered}
                    onPress={() =>
                      setPage({ kind: "board", selection: { laneId: section.id, cardId: item.id } })
                    }
                  />
                ))
              ) : (
                <AppText className="px-4 py-3 text-sm text-foreground-muted">
                  {query.isPending ? gt`Loading…` : tab === "mcp" ? gt`No servers` : gt`No skills`}
                </AppText>
              )}
            </SettingsSection>
          ))}
          {lane && card ? (
            <CardActions
              environmentId={environmentId}
              card={card}
              lane={lane}
              lanes={lanes}
              onClose={back}
              onSaved={saved}
              onEdit={setPage}
            />
          ) : null}
        </>
      )}
    </ManagementSheet>
  );
}

function CardActions({
  environmentId,
  card,
  lane,
  lanes,
  onClose,
  onSaved,
  onEdit,
}: {
  readonly environmentId: EnvironmentId;
  readonly card: ToolsBoardCard;
  readonly lane: ToolsBoardLane;
  readonly lanes: readonly ToolsBoardLane[];
  readonly onClose: () => void;
  readonly onSaved: (message?: string) => void;
  readonly onEdit: (page: BoardPage) => void;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const laneLabel = useLaneLabel();
  const task = useManagementTask();
  const update = useManagementCommand(serverEnvironment.updateSettings);
  const signOut = useManagementCommand(serverEnvironment.mcpGatewaySignOut);
  const adopt = useManagementCommand(serverEnvironment.adoptMcpServer);
  const share = useManagementCommand(serverEnvironment.shareSkill);
  const removeLegacy = useManagementCommand(agentSettingsEnvironment.mcp.delete);
  const removeSkill = useManagementCommand(agentSettingsEnvironment.skills.delete);
  const toggleSkill = useManagementCommand(agentSettingsEnvironment.skills.setEnabled);
  const loadSkills = useManagementCommand(agentSettingsEnvironment.skills.list);
  const canManageServers = useAtomValue(
    serverEnvironment.adoptMcpServer.permissionAtom(environmentId),
  );
  const canShare = useAtomValue(serverEnvironment.shareSkill.permissionAtom(environmentId));
  const canRemoveLegacy = useAtomValue(
    agentSettingsEnvironment.mcp.delete.permissionAtom(environmentId),
  );
  const canRemoveSkill = useAtomValue(
    agentSettingsEnvironment.skills.delete.permissionAtom(environmentId),
  );
  const canEditSkill = useAtomValue(
    agentSettingsEnvironment.skills.update.permissionAtom(environmentId),
  );
  const canToggleSkill = useAtomValue(
    agentSettingsEnvironment.skills.setEnabled.permissionAtom(environmentId),
  );

  const move = (action: ToolsBoardAction) =>
    void task.run(async () => {
      switch (action.kind) {
        case "blocked":
          return;
        case "settings":
          if ((await update({ environmentId, input: { patch: action.patch } })) !== null) onSaved();
          return;
        case "adopt":
          if ((await adopt({ environmentId, input: action.input })) !== null) onSaved();
          return;
        case "share": {
          const result = await share({ environmentId, input: action.input });
          if (result)
            onSaved(
              result.warnings.map((w) => w.providerInstanceId + " · " + w.message).join("\n"),
            );
        }
      }
    });
  const remove = () =>
    void task.run(async () => {
      switch (card.kind) {
        case "file":
          return;
        case "legacy":
          if ((await removeLegacy({ environmentId, input: { id: card.server.id } })) !== null)
            onSaved();
          return;
        case "skill":
          if (
            (await removeSkill({
              environmentId,
              input: { target: skillMutationTarget(card.skill) },
            })) !== null
          )
            onSaved();
          return;
        case "server":
          if (
            card.config.transport.type === "http" &&
            (await signOut({ environmentId, input: { server: card.name } })) === null
          )
            return;
          if (
            (await update({
              environmentId,
              input: { patch: toolsBoardRemoveServer(card.name) },
            })) !== null
          )
            onSaved();
      }
    });

  const writableSkill = card.kind === "skill" && !card.skill.readOnly;
  const transport =
    card.kind === "server"
      ? card.config.transport
      : card.kind === "file"
        ? card.server.transport
        : undefined;
  const endpoint =
    card.kind === "legacy"
      ? card.server.transport === "stdio"
        ? card.server.command
        : card.server.url
      : transport?.type === "stdio"
        ? transport.command
        : transport?.url;
  const unlinkOnly = writableSkill && card.target.length > 0;
  const removeLabel = unlinkOnly ? gt`Remove from T3` : gt`Delete`;
  const canRemove =
    card.kind === "legacy"
      ? canRemoveLegacy
      : card.kind === "server"
        ? canManageServers
        : writableSkill && canRemoveSkill;
  const isImport = card.kind === "legacy" || card.kind === "file";
  const canMove = card.kind === "skill" ? canShare : canManageServers;
  return (
    <Sheet title={card.name} dismissDisabled={task.pending} onClose={onClose}>
      <SheetScrollView contentContainerStyle={{ padding: 16, gap: 16 }}>
        <ManagementError message={task.error} />
        {endpoint ? (
          <AppText selectable className="text-sm text-foreground-muted">
            {endpoint}
          </AppText>
        ) : null}
        {card.kind === "file" || card.kind === "skill" ? (
          <AppText selectable className="text-sm text-foreground-muted">
            {card.kind === "file" ? card.source.file : card.skill.path}
          </AppText>
        ) : null}
        {canMove && card.copyName && !card.blocked ? (
          <ListActionRow
            label={gt`Duplicate`}
            disabled={task.pending}
            onPress={() => move(toolsBoardDuplicate(card))}
          />
        ) : null}
        {card.blocked ? (
          <AppText className="text-sm text-foreground-muted">
            {toolsBoardBlockMessage(card.blocked, resolve)}
          </AppText>
        ) : canMove ? (
          <SettingsSection
            title={
              isImport && lane.id !== "all"
                ? gt`Add ${{ name: card.targetName }} to`
                : lane.id === "all"
                  ? gt`Copy to provider`
                  : gt`Move to`
            }
            footer={
              card.kind === "file"
                ? gt`T3 imports the server and its credentials. The original file stays unchanged.`
                : undefined
            }
          >
            {lanes.map((destination) => {
              const action = toolsBoardDrop(card, lane, destination);
              if (action.kind === "blocked" && action.reason === "same-lane") return null;
              return (
                <ListActionRow
                  key={destination.id}
                  label={laneLabel(destination)}
                  disabled={task.pending || action.kind === "blocked"}
                  description={
                    action.kind === "blocked"
                      ? toolsBoardBlockMessage(action.reason, resolve)
                      : undefined
                  }
                  onPress={() => move(action)}
                />
              );
            })}
          </SettingsSection>
        ) : null}
        {card.kind === "skill" && !card.blocked && canShare ? (
          <SkillTargets card={card} lanes={lanes} pending={task.pending} onMove={move} />
        ) : null}
        {writableSkill ? (
          <ManagementToggle
            label={gt`Enabled`}
            value={card.skill.enabled}
            disabled={!canToggleSkill || task.pending}
            onChange={(enabled) =>
              void task.run(async () => {
                if (
                  (await toggleSkill({
                    environmentId,
                    input: { target: skillMutationTarget(card.skill), enabled },
                  })) !== null
                )
                  onSaved();
              })
            }
          />
        ) : null}
        <SettingsSection>
          {card.kind === "server" && canManageServers ? (
            <ListRow
              label={gt`Edit server`}
              disabled={task.pending}
              onPress={() => onEdit({ kind: "server", server: card })}
            />
          ) : null}
          {writableSkill && canEditSkill ? (
            <ListRow
              label={gt`Edit skill`}
              disabled={task.pending}
              onPress={() =>
                void task.run(async () => {
                  const result = await loadSkills({
                    environmentId,
                    input: { includeBody: true, forceReload: true },
                  });
                  if (!result) return;
                  const current = result.skills.find(
                    (item) => item.path === card.skill.path && item.name === card.name,
                  );
                  if (!current || current.body === undefined || current.readOnly) {
                    throw new Error(gt`This skill changed. Refresh the list and try again.`);
                  }
                  onEdit({
                    kind: "skill",
                    skill: {
                      ...current,
                      ...(card.skill.sharing ? { sharing: card.skill.sharing } : {}),
                    },
                  });
                })
              }
            />
          ) : null}
          {canRemove ? (
            <ListActionRow
              label={removeLabel}
              tone="danger"
              disabled={task.pending}
              onPress={() =>
                Alert.alert(
                  unlinkOnly
                    ? gt`Remove ${{ name: card.name }} from T3?`
                    : gt`Delete ${{ name: card.name }}?`,
                  unlinkOnly ? gt`The skill stays available to providers.` : undefined,
                  [
                    { text: gt`Cancel`, style: "cancel" },
                    { text: removeLabel, style: "destructive", onPress: remove },
                  ],
                )
              }
            />
          ) : null}
        </SettingsSection>
      </SheetScrollView>
    </Sheet>
  );
}

function SkillTargets({
  card,
  lanes,
  pending,
  onMove,
}: {
  readonly card: Extract<ToolsBoardCard, { kind: "skill" }>;
  readonly lanes: readonly ToolsBoardLane[];
  readonly pending: boolean;
  readonly onMove: (action: ToolsBoardAction) => void;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const laneLabel = useLaneLabel();
  const [selected, setSelected] = useState<readonly ProviderInstanceId[] | null>(null);
  const supported = lanes.flatMap((lane) =>
    lane.provider &&
    (supportsSkillSharing(lane.provider.driver) ||
      card.skill.sharing?.requiredProviders.includes(lane.provider.instanceId))
      ? [{ id: lane.provider.instanceId, label: laneLabel(lane) }]
      : [],
  );
  if (supported.length < 2) return null;
  if (!selected)
    return (
      <Button
        label={gt`Choose providers`}
        disabled={pending}
        onPress={() =>
          setSelected(
            card.target === "all" ? supported.map((provider) => provider.id) : card.target,
          )
        }
      />
    );
  const action = toolsBoardSetTarget(card, selected);
  return (
    <View className="gap-2">
      {supported.map(({ id, label }) => {
        return (
          <ManagementToggle
            key={id}
            label={label}
            value={selected.includes(id)}
            disabled={pending}
            onChange={(enabled) =>
              setSelected(enabled ? [...selected, id] : selected.filter((item) => item !== id))
            }
          />
        );
      })}
      {action.kind === "blocked" ? (
        <ManagementError message={toolsBoardBlockMessage(action.reason, resolve)} />
      ) : null}
      <Button
        label={selected.length ? gt`Save` : gt`T3 only`}
        tone="primary"
        loading={pending}
        disabled={pending || action.kind === "blocked"}
        onPress={() => onMove(action)}
      />
    </View>
  );
}
