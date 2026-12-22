import { RegistryContext, useAtomValue } from "@effect/atom-react";
import {
  buildToolsBoard,
  toolsBoardBlockMessage,
  toolsBoardRemoveServer,
  type ToolsBoardAction,
  type ToolsBoardCard,
} from "@t3tools/client-runtime/tools-board";
import { isManagedSettingPath, type EnvironmentId, type SkillDescriptor } from "@t3tools/contracts";
import { useGT, useMessages, T } from "gt-react";
import { PlusIcon, RefreshCwIcon, SearchIcon, XIcon } from "lucide-react";
import { useContext, useState } from "react";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { AtomRegistry } from "effect/reactivity";
import { requestConfirmDialog } from "~/confirmDialog";
import { cn } from "~/lib/utils";
import { agentSettingsEnvironment } from "~/state/agentSettings";
import { useEnvironmentProviders } from "~/state/environments";
import { useServerConfigs } from "~/state/entities";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { ExtensionStoreButton } from "../mcp-workspace/ExtensionStore";
import { useMcpServerDialog } from "../settings/McpServerDialog";
import { useSettingsCommand, useSettingsMutation } from "../settings/useSettingsMutation";
import { Button } from "../ui/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../ui/input-group";
import { ToggleGroup, ToggleGroupItem } from "../ui/toggle-group";
import { toastManager } from "../ui/toast";
import { BoardLanes } from "./BoardLanes";
import {
  boardMove,
  isDestination,
  previewBoardMoves,
  serverMoveVisible,
  type BoardMove,
} from "./boardMove";
import { CardDetails } from "./CardDetails";
import { SkillEditorDialog, skillTarget } from "./SkillEditorDialog";

type Tab = "mcp" | "skills";
interface BoardProps {
  environmentId: EnvironmentId;
  tab: Tab;
  embedded?: boolean;
  onTabChange?: (value: Tab) => void;
  onBrowseStore?: () => void;
}

export function ToolsBoard(props: BoardProps) {
  const config = useServerConfigs().get(props.environmentId);
  if (!config) return null;
  if ((config.environment.capabilities.toolsBoardVersion ?? 0) < 1)
    return (
      <p className="text-sm text-muted-foreground">
        <T>Update this environment to manage MCP servers and skills.</T>
      </p>
    );
  return <BoardSession key={JSON.stringify([props.environmentId, props.tab])} {...props} />;
}

function BoardSession({ environmentId, tab, embedded, onTabChange, onBrowseStore }: BoardProps) {
  const gt = useGT();
  const m = useMessages();
  const config = useServerConfigs().get(environmentId);
  const providers = useEnvironmentProviders().get(environmentId) ?? [];
  const registry = useContext(RegistryContext);
  const settingsAtom = serverEnvironment.settingsValueAtom(environmentId);
  const settings = useAtomValue(settingsAtom);
  const canAdopt = useAtomValue(serverEnvironment.adoptMcpServer.permissionAtom(environmentId));
  const canShare = useAtomValue(serverEnvironment.shareSkill.permissionAtom(environmentId));
  const canRemoveLegacy = useAtomValue(
    agentSettingsEnvironment.mcp.delete.permissionAtom(environmentId),
  );
  const agents = useEnvironmentQuery(
    tab === "mcp" && canAdopt
      ? serverEnvironment.agentMcpServers({ environmentId, input: {} })
      : null,
    m,
  );
  const icons = useEnvironmentQuery(
    tab === "mcp" && settings?.mcpGatewayEnabled
      ? serverEnvironment.mcpServerIcons({ environmentId, input: {} })
      : null,
    m,
  );
  const skillList =
    tab === "skills"
      ? agentSettingsEnvironment.skills.listQuery({
          environmentId,
          input: { includeSharing: true, forceReload: true },
        })
      : null;
  const skills = useEnvironmentQuery(skillList, m);
  const [moves, setMoves] = useState<readonly BoardMove[]>([]);
  const query = tab === "mcp" ? agents : skills;
  const [search, setSearch] = useState("");
  const [selection, select] = useState<string | null>(null);
  const [editing, editSkill] = useState<SkillDescriptor | null | undefined>();
  const editor = useMcpServerDialog({
    environmentId,
    names: new Set(Object.keys(settings?.mcpServers ?? {})),
  });
  const save = useSettingsCommand(serverEnvironment.updateSettings);
  const adopt = useSettingsCommand(serverEnvironment.adoptMcpServer);
  const share = useSettingsCommand(serverEnvironment.shareSkill);
  const signOut = useSettingsCommand(serverEnvironment.mcpGatewaySignOut);
  const removeLegacy = useSettingsCommand(agentSettingsEnvironment.mcp.delete);
  const loadSkills = useSettingsCommand(agentSettingsEnvironment.skills.list);
  const removeSkill = useSettingsCommand(agentSettingsEnvironment.skills.delete);
  const toggleSkill = useSettingsCommand(agentSettingsEnvironment.skills.setEnabled);
  const operation = useSettingsMutation({
    mutationFn: async (run: () => Promise<boolean>) => run(),
    onSuccess: (done) => {
      if (!done) return;
      select(null);
      if (tab === "skills") skills.refresh();
    },
    onError: (error) =>
      toastManager.add({
        type: "error",
        title: error instanceof Error ? error.message : String(error),
      }),
  });
  if (!settings) return null;
  const savedLanes = buildToolsBoard({
    tab,
    settings,
    providers,
    version: config?.environment.capabilities.toolsBoardVersion ?? 1,
    agentServers: agents.data?.servers ?? [],
    skills: skills.data?.skills ?? [],
  }).map((lane) => {
    const name = lane.provider?.displayName || lane.provider?.instanceId;
    const duplicate =
      name &&
      providers.some(
        (provider) =>
          provider.instanceId !== lane.provider?.instanceId && provider.displayName === name,
      );
    return {
      ...lane,
      label:
        (duplicate ? `${name} · ${lane.provider?.instanceId}` : name) ??
        (lane.id === "all"
          ? gt`All providers`
          : lane.id === "disabled"
            ? gt`Disabled`
            : gt`Only in T3`),
    };
  });
  const lanes = previewBoardMoves(savedLanes, moves);
  const isMoving = (card: ToolsBoardCard) =>
    moves.some((move) => move.card.id === card.id || move.name === card.name);
  const logos = new Map(
    (agents.data?.servers ?? []).flatMap((server) =>
      server.icon && server.transport?.type === "http"
        ? [[server.transport.url, server.icon] as const]
        : [],
    ),
  );
  const serverIcons = Object.fromEntries(
    Object.entries(settings.mcpServers).flatMap(([name, server]) => {
      const icon =
        icons.data?.icons[name] ??
        (server.transport.type === "http" ? logos.get(server.transport.url) : undefined);
      return icon ? [[name, icon]] : [];
    }),
  );
  const selected = lanes.flatMap((l) => l.cards).find((c) => c.id === selection);
  const canAdd =
    tab === "skills"
      ? canShare
      : canAdopt && !config?.managedPolicy?.lockedSettings.includes("mcpServers");
  const canChange = (card: ToolsBoardCard) => {
    if (operation.isPending || isMoving(card)) return false;
    if (card.kind === "skill") return canShare;
    const name = card.kind === "server" ? card.name : card.targetName;
    return (
      canAdd &&
      !isManagedSettingPath(config?.managedPolicy, `mcpServers.${name}`) &&
      !isManagedSettingPath(config?.managedPolicy, `mcpServerProviders.${name}`) &&
      (card.kind !== "legacy" || canRemoveLegacy)
    );
  };
  const move = async (action: ToolsBoardAction, card: ToolsBoardCard) => {
    if (action.kind === "blocked") {
      toastManager.add({ type: "info", title: toolsBoardBlockMessage(action.reason, m) });
      return;
    }
    if (!canChange(card)) return;
    const pending = boardMove(card, action);
    const destinations = lanes.filter((lane) => isDestination(pending, lane));
    const destination = destinations.map((lane) => lane.label).join(", ");
    setMoves((previous) => [...previous, pending]);
    select(null);
    try {
      switch (action.kind) {
        case "adopt":
          await adopt({ environmentId, input: action.input });
          break;
        case "settings":
          await save({ environmentId, input: { patch: action.patch } });
          break;
        case "share": {
          const result = await share({ environmentId, input: action.input });
          for (const warning of result.warnings)
            toastManager.add({
              type: "info",
              title: warning.providerInstanceId,
              description: warning.message,
            });
          break;
        }
      }
      const name = pending.name;
      toastManager.add({
        type: "success",
        title: pending.copy
          ? gt`Copied ${{ name: card.name }} to ${{ destination }}`
          : action.kind === "adopt"
            ? gt`Added ${{ server: name }}`
            : gt`Moved ${{ name }} to ${{ destination }}`,
      });
      // Keep the preview until the refreshed list or the server settings stream catches up.
      if (skillList) {
        registry.refresh(skillList);
        await Effect.runPromise(
          AtomRegistry.getResult(registry, skillList, { suspendOnWaiting: true }).pipe(
            Effect.ignore,
          ),
        );
      } else {
        await Effect.runPromise(
          AtomRegistry.toStream(registry, settingsAtom).pipe(
            Stream.filter((snapshot) => serverMoveVisible(pending, snapshot)),
            Stream.runHead,
            Effect.timeoutOption("10 seconds"),
          ),
        );
      }
    } catch (error) {
      toastManager.add({
        type: "error",
        title: error instanceof Error ? error.message : String(error),
      });
    }
    setMoves((previous) => previous.filter((entry) => entry !== pending));
  };
  const remove = (card: ToolsBoardCard) =>
    operation.mutate(async () => {
      if (
        !(await requestConfirmDialog(gt`Remove ${{ name: card.name }} from T3?`, {
          variant: "destructive",
        }))
      )
        return false;
      switch (card.kind) {
        case "server":
          if (card.config.transport.type === "http")
            await signOut({ environmentId, input: { server: card.name } });
          await save({ environmentId, input: { patch: toolsBoardRemoveServer(card.name) } });
          break;
        case "legacy":
          await removeLegacy({ environmentId, input: { id: card.server.id } });
          break;
        case "skill":
          await removeSkill({ environmentId, input: { target: skillTarget(card.skill) } });
          break;
        case "file":
          return false;
      }
      return true;
    });
  return (
    <div className={cn("min-w-0 space-y-4", embedded && "px-5 pb-5")}>
      <div className="flex flex-wrap items-center gap-2">
        {!embedded ? (
          <ToggleGroup
            value={[tab]}
            onValueChange={([next]) => {
              if (next === "skills" || next === "mcp") onTabChange?.(next);
            }}
          >
            <ToggleGroupItem value="mcp">
              <T>MCP servers</T>
            </ToggleGroupItem>
            <ToggleGroupItem value="skills">
              <T>Skills</T>
            </ToggleGroupItem>
          </ToggleGroup>
        ) : null}
        <div className="min-w-36 flex-1">
          <InputGroup>
            <InputGroupAddon>
              <SearchIcon aria-hidden />
            </InputGroupAddon>
            <InputGroupInput
              type="search"
              aria-label={gt`Search`}
              placeholder={gt`Search`}
              value={search}
              onValueChange={setSearch}
            />
            {search && (
              <InputGroupAddon align="inline-end">
                <Button
                  variant="ghost-muted"
                  size="icon-xs"
                  aria-label={gt`Clear search`}
                  onClick={() => setSearch("")}
                >
                  <XIcon />
                </Button>
              </InputGroupAddon>
            )}
          </InputGroup>
        </div>
        <div className="ms-auto flex items-center gap-2">
          <Button
            size="icon-xs"
            variant="ghost-muted"
            disabled={query.isPending || operation.isPending}
            onClick={query.refresh}
            aria-label={gt`Refresh`}
          >
            <RefreshCwIcon />
          </Button>
          <ExtensionStoreButton
            environmentId={environmentId}
            initialKind={tab === "skills" ? "skill" : "mcp"}
            onInstalled={skills.refresh}
            {...(onBrowseStore ? { onBrowse: onBrowseStore } : {})}
          />
          <Button
            size="xs"
            disabled={!canAdd || operation.isPending}
            onClick={() => (tab === "mcp" ? editor.add() : editSkill(null))}
          >
            <PlusIcon />
            {tab === "mcp" ? gt`Add server` : gt`New skill`}
          </Button>
        </div>
      </div>
      <p className="text-xs text-muted-foreground">
        {(config?.environment.capabilities.toolsBoardVersion ?? 0) < 2
          ? gt`Update this environment to copy servers and skills.`
          : gt`Drag from All providers to create a copy. Drag between accounts to move a card.`}
        {tab === "mcp" ? (
          <>
            {" "}
            <T>Provider files stay unchanged.</T>
          </>
        ) : null}
      </p>
      {query.error ? (
        <p role="alert" className="text-sm text-destructive">
          {query.error}
        </p>
      ) : query.isPending && !query.data ? (
        <p role="status" className="text-sm text-muted-foreground">
          <T>Loading…</T>
        </p>
      ) : null}
      <BoardLanes
        lanes={lanes}
        search={search.trim().toLocaleLowerCase()}
        icons={serverIcons}
        environmentId={environmentId}
        runtime={tab === "mcp" && (config?.environment.capabilities.mcpWorkspaceVersion ?? 0) >= 1}
        canChange={canChange}
        isMoving={isMoving}
        onDetails={(card) => select(card.id)}
        onMove={move}
      />
      {selected ? (
        <CardDetails
          key={selected.id}
          card={selected}
          environmentId={environmentId}
          lanes={lanes}
          canChange={canChange(selected)}
          busy={operation.isPending}
          onClose={() => select(null)}
          onEdit={() => {
            if (selected.kind === "server") {
              select(null);
              editor.edit(selected.name, selected.config);
            }
            if (selected.kind === "skill")
              operation.mutate(async () => {
                const result = await loadSkills({
                  environmentId,
                  input: { includeBody: true, forceReload: true },
                });
                const current = result.skills.find(
                  (skill) => skill.path === selected.skill.path && skill.name === selected.name,
                );
                if (!current || current.body === undefined || current.readOnly)
                  throw new Error(gt`This skill changed. Refresh the list and try again.`);
                editSkill({
                  ...current,
                  ...(selected.skill.sharing ? { sharing: selected.skill.sharing } : {}),
                });
                select(null);
                return false;
              });
          }}
          onMove={(action) => void move(action, selected)}
          onRemove={() => remove(selected)}
          onToggle={(enabled) =>
            operation.mutate(async () => {
              if (selected.kind === "server")
                await save({
                  environmentId,
                  input: {
                    patch: { mcpServers: { [selected.name]: { ...selected.config, enabled } } },
                  },
                });
              if (selected.kind === "skill")
                await toggleSkill({
                  environmentId,
                  input: { target: skillTarget(selected.skill), enabled },
                });
              return true;
            })
          }
        />
      ) : null}
      {editor.dialog}
      {editing !== undefined ? (
        <SkillEditorDialog
          skill={editing}
          environmentId={environmentId}
          onClose={() => editSkill(undefined)}
          onSaved={() => {
            editSkill(undefined);
            skills.refresh();
          }}
        />
      ) : null}
    </div>
  );
}
