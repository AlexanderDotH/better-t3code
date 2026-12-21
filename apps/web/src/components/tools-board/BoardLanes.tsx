import { runtimeStatePresentation } from "../mcp-management/providerPresentation";
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  pointerWithin,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type KeyboardCoordinateGetter,
} from "@dnd-kit/core";
import {
  toolsBoardDrop,
  toolsBoardDuplicate,
  toolsBoardBlockMessage,
  type ToolsBoardAction,
  type ToolsBoardCard,
  type ToolsBoardLane,
} from "@t3tools/client-runtime/tools-board";
import { type McpRuntimeServer, type EnvironmentId } from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react";
import {
  BanIcon,
  BookOpenIcon,
  ChevronRightIcon,
  CopyIcon,
  EllipsisIcon,
  GripVerticalIcon,
  LayersIcon,
  BoxIcon,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { cn } from "~/lib/utils";
import { McpServerIcon } from "../McpServerIcon";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";
import {
  Menu,
  MenuTrigger,
  MenuPopup,
  MenuItem,
  MenuGroupLabel,
  MenuGroup,
  MenuSeparator,
} from "../ui/menu";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { aggregateMcpRuntimeStatus } from "../mcp-management/mcpRuntimePresentation";
import { useRuntimeServers } from "./BoardRuntime";

export type Lane = ToolsBoardLane & { label: string };
type BoardProps = {
  environmentId: EnvironmentId;
  lanes: readonly Lane[];
  runtime: boolean;
  search: string;
  icons: Readonly<Record<string, string>>;
  canChange: (card: ToolsBoardCard) => boolean;
  onDetails: (card: ToolsBoardCard) => void;
  isMoving: (card: ToolsBoardCard) => boolean;
  onMove: (action: ToolsBoardAction, card: ToolsBoardCard) => void;
};

const stepLane: KeyboardCoordinateGetter = (event, { context, currentCoordinates }) => {
  const backwards = event.code === "ArrowUp" || event.code === "ArrowLeft";
  if (!backwards && event.code !== "ArrowDown" && event.code !== "ArrowRight") return;
  const { droppableRects, collisionRect, over } = context;
  if (!collisionRect || !over) return;
  event.preventDefault();
  const rows = [...droppableRects.entries()].sort((a, b) => a[1].top - b[1].top);
  const current = rows.findIndex(([id]) => id === over.id);
  const next = rows[current + (backwards ? -1 : 1)]?.[1];
  if (!next) return;
  return {
    x: currentCoordinates.x,
    y:
      currentCoordinates.y +
      next.top +
      next.height / 2 -
      collisionRect.top -
      collisionRect.height / 2,
  };
};

function LaneIcon({ lane }: { lane: Lane }) {
  if (lane.provider) {
    return (
      <ProviderInstanceIcon
        driverKind={lane.provider.driver}
        displayName={lane.label}
        accentColor={lane.provider.accentColor}
        size="compact"
      />
    );
  }
  if (lane.id === "all") return <LayersIcon className="size-4 shrink-0 text-muted-foreground" />;
  if (lane.id === "disabled") return <BanIcon className="size-4 shrink-0 text-muted-foreground" />;
  return <BoxIcon className="size-4 shrink-0 text-muted-foreground" />;
}

function LaneRow({
  lane,
  cards,
  searching,
  drop,
  render,
}: {
  lane: Lane;
  cards: readonly ToolsBoardCard[];
  searching: boolean;
  drop: ToolsBoardAction | undefined;
  render: (card: ToolsBoardCard) => ReactNode;
}) {
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  const { setNodeRef, isOver } = useDroppable({ id: lane.id });
  const covered = cards.filter((card) => card.kind === "file" && card.covered);
  const primary = cards.filter((card) => card.kind !== "file" || !card.covered);
  const count = searching ? cards.length : primary.length;
  const target = drop !== undefined && drop.kind !== "blocked";
  return (
    <section
      ref={setNodeRef}
      data-board-lane={lane.id}
      aria-label={lane.label}
      className={cn(
        "grid min-w-0 items-start gap-2 p-2.5 @min-[35rem]/board:grid-cols-[9rem_minmax(0,1fr)] @min-[35rem]/board:gap-3",
        target && "bg-muted/35",
        isOver && target && "bg-primary/10 ring-2 ring-inset ring-ring",
      )}
    >
      <h3 className="flex min-w-0 items-center gap-2 px-1 py-0.5 text-sm font-medium @min-[35rem]/board:py-2.5">
        <LaneIcon lane={lane} />
        <span className="min-w-0 wrap-anywhere">{lane.label}</span>
        <span className="ms-auto text-xs tabular-nums text-muted-foreground">{count}</span>
      </h3>
      <div className="grid max-h-[min(50dvh,22.75rem)] min-w-0 grid-cols-[repeat(auto-fill,minmax(min(100%,12rem),1fr))] gap-2 overflow-y-auto [scrollbar-width:thin]">
        {primary.map(render)}
        {count === 0 ? (
          <div className="col-span-full flex min-h-10 items-center justify-center rounded-lg border border-dashed text-xs text-muted-foreground">
            <T>Drop here</T>
          </div>
        ) : null}
        {covered.length > 0 && (
          <>
            {!searching && (
              <button
                type="button"
                className="col-span-full flex w-full cursor-pointer items-center gap-1.5 rounded-md px-1 py-1 text-start text-xs text-muted-foreground hover:bg-muted/50 hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                aria-expanded={expanded}
                onClick={() => setExpanded(!expanded)}
              >
                <ChevronRightIcon className={cn("size-3 shrink-0", expanded && "rotate-90")} />
                <span className="truncate">{gt`Covered by T3`}</span>
                <span className="tabular-nums">{covered.length}</span>
              </button>
            )}
            {expanded || searching ? covered.map(render) : null}
          </>
        )}
      </div>
    </section>
  );
}

function cardId(lane: Lane, card: ToolsBoardCard) {
  return JSON.stringify([lane.id, card.id]);
}

function serverCaption(card: ToolsBoardCard) {
  if (card.kind !== "server") return;
  const transport = card.config.transport;
  if (transport.type === "stdio")
    return transport.command.trim().split(/\s/)[0]?.split(/[\\/]/).at(-1) || "stdio";
  const url = URL.parse(transport.url);
  return url && (url.protocol === "https:" || url.protocol === "http:") ? url.host : "HTTP";
}

function BoardCard({
  card,
  lane,
  servers,
  board,
}: {
  card: ToolsBoardCard;
  lane: Lane;
  servers: readonly McpRuntimeServer[];
  board: BoardProps;
}) {
  const gt = useGT();
  const m = useMessages();
  const [menuOpen, setMenuOpen] = useState(false);
  const moving = board.isMoving(card);
  const disabled = !!card.blocked || !board.canChange(card);
  const { setNodeRef, setActivatorNodeRef, attributes, listeners, isDragging } = useDraggable({
    id: cardId(lane, card),
    disabled,
  });
  const status = aggregateMcpRuntimeStatus(servers);
  const subtitle =
    card.kind === "file"
      ? card.covered
        ? gt`Covered by T3`
        : card.source.file
      : card.kind === "legacy"
        ? gt`Legacy`
        : card.kind === "skill"
          ? card.skill.description
          : serverCaption(card);
  const reason = card.blocked ? toolsBoardBlockMessage(card.blocked, m) : undefined;
  const off = moving
    ? lane.id === "disabled"
    : (card.kind === "server" && !card.config.enabled) ||
      (card.kind === "skill" && !card.skill.enabled) ||
      (card.kind === "legacy" && !card.server.enabled) ||
      (card.kind === "file" && card.source.disabled);
  const icon = card.kind === "file" ? card.server.icon : board.icons[card.name];
  const command =
    card.kind === "server"
      ? card.config.transport.type === "stdio"
      : card.kind === "legacy"
        ? card.server.transport === "stdio"
        : card.kind === "file" && card.server.transport?.type === "stdio";
  const override =
    card.kind === "server"
      ? card.config.overrideOf
      : card.kind === "skill"
        ? card.skill.sharing?.overrideOf
        : undefined;
  const state = [
    ...new Set(servers.map((server) => runtimeStatePresentation(server.state, m).label)),
  ].join(", ");
  const caption = off ? gt`Disabled` : reason && card.blocked !== "covered" ? reason : subtitle;
  const moves =
    disabled || !menuOpen
      ? []
      : board.lanes.flatMap((target) => {
          const action = toolsBoardDrop(card, lane, target);
          return action.kind === "blocked" ? [] : [{ target, action }];
        });
  const disable = moves.find(({ target }) => target.id === "disabled");
  const destinations = moves.filter(({ target }) => target.id !== "disabled");
  return (
    <div
      ref={setNodeRef}
      aria-busy={moving}
      onContextMenu={(event) => {
        event.preventDefault();
        if (!moving) setMenuOpen(true);
      }}
      className={cn(
        "flex min-w-0 items-center gap-1 rounded-lg border border-border/80 bg-card px-1.5 py-1.5 hover:border-foreground/25",
        off && "text-muted-foreground",
        isDragging && "opacity-30",
        card.kind === "file" && card.covered && "opacity-60",
      )}
    >
      <button
        type="button"
        ref={setActivatorNodeRef}
        {...attributes}
        {...listeners}
        disabled={disabled}
        aria-label={gt`Move ${{ name: card.name }}`}
        onClick={() => setMenuOpen(true)}
        className={cn(
          "shrink-0 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
          !disabled && "group/handle cursor-grab touch-none active:cursor-grabbing",
        )}
      >
        <span className="relative flex size-7 shrink-0 items-center justify-center rounded-md bg-muted/60">
          <span className="group-hover/handle:hidden group-focus-visible/handle:hidden">
            {card.kind === "skill" ? (
              <BookOpenIcon className="size-4 text-muted-foreground" />
            ) : (
              <McpServerIcon icon={icon} command={command} />
            )}
          </span>
          <GripVerticalIcon className="hidden size-4 group-hover/handle:block group-focus-visible/handle:block" />
          {!off && status.tone !== "gray" ? (
            <span
              aria-hidden
              className={cn(
                "absolute -end-0.5 -bottom-0.5 size-2 rounded-full ring-2 ring-background",
                status.tone === "green"
                  ? "bg-success"
                  : status.tone === "orange"
                    ? "bg-warning"
                    : "bg-error",
              )}
            />
          ) : null}
        </span>
      </button>
      <SharedTooltipTrigger
        label={[card.name, caption, state].filter(Boolean).join(" · ")}
        render={
          <button
            type="button"
            className="min-w-0 flex-1 rounded px-1 py-0.5 text-start outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            onPointerDown={(event) => {
              if (event.pointerType === "mouse") listeners?.onPointerDown?.(event);
            }}
            disabled={moving}
            onClick={() => board.onDetails(card)}
          />
        }
      >
        <span className="block min-w-0">
          <span className="flex items-center gap-1 text-sm font-medium">
            <span className="truncate">{card.name}</span>
            {override && lane.provider ? (
              <CopyIcon
                className="size-3 shrink-0 text-primary"
                aria-label={gt`Copy of ${{ name: override }}`}
              />
            ) : null}
          </span>
          <span className="block truncate text-xs text-muted-foreground">{caption}</span>
          {state ? <span className="sr-only">{state}</span> : null}
        </span>
      </SharedTooltipTrigger>
      {moving ? (
        <span className="grid size-6 shrink-0 place-items-center">
          <Spinner size="sm" tone="muted" />
        </span>
      ) : (
        <Menu open={menuOpen} onOpenChange={setMenuOpen}>
          <MenuTrigger
            render={
              <Button
                size="icon-xs"
                variant="ghost-muted"
                aria-label={gt`Actions for ${{ name: card.name }}`}
              />
            }
          >
            <EllipsisIcon />
          </MenuTrigger>
          <MenuPopup align="end">
            <MenuItem onClick={() => board.onDetails(card)}>
              <T>Details</T>
            </MenuItem>
            {!disabled && card.copyName ? (
              <MenuItem onClick={() => board.onMove(toolsBoardDuplicate(card), card)}>
                <CopyIcon />
                <T>Duplicate</T>
              </MenuItem>
            ) : null}
            {disable ? (
              <MenuItem onClick={() => board.onMove(disable.action, card)}>
                <BanIcon />
                <T>Disable</T>
              </MenuItem>
            ) : null}
            {destinations.length ? (
              <>
                <MenuSeparator />
                <MenuGroup>
                  <MenuGroupLabel>
                    {card.kind === "file" || (card.kind === "legacy" && lane.id !== "all")
                      ? gt`Add to T3`
                      : lane.id === "all"
                        ? gt`Copy to provider`
                        : gt`Move to`}
                  </MenuGroupLabel>
                  {destinations.map(({ target, action }) => (
                    <MenuItem key={target.id} onClick={() => board.onMove(action, card)}>
                      <LaneIcon lane={target} />
                      {target.label}
                    </MenuItem>
                  ))}
                </MenuGroup>
              </>
            ) : null}
          </MenuPopup>
        </Menu>
      )}
    </div>
  );
}

export function BoardLanes(props: BoardProps) {
  const gt = useGT();
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: stepLane }),
  );
  const servers = useRuntimeServers(
    props.environmentId,
    props.runtime ? props.lanes.flatMap((l) => (l.provider ? [l.provider.instanceId] : [])) : [],
  );
  const [activeId, setActiveId] = useState<string | null>(null);
  const source =
    activeId === null
      ? undefined
      : props.lanes.find((l) => l.cards.some((c) => cardId(l, c) === activeId));
  const active = source?.cards.find((c) => cardId(source, c) === activeId);
  // Keep every destination and its full contents for routing and duplicate checks.
  const rows = props.lanes.map((lane) => ({
    lane,
    cards:
      !props.search || lane.label.toLocaleLowerCase().includes(props.search)
        ? lane.cards
        : lane.cards.filter((card) => card.name.toLocaleLowerCase().includes(props.search)),
  }));
  if (props.search && rows.every(({ cards }) => cards.length === 0)) {
    return (
      <p
        role="status"
        className="py-4 text-center text-sm text-muted-foreground"
      >{gt`No results found.`}</p>
    );
  }
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={(args) => {
        // A tall row's first card can be closer to the preceding row's center than its own.
        const rect = args.collisionRect;
        return pointerWithin({
          ...args,
          pointerCoordinates: args.pointerCoordinates ?? {
            x: rect.left + rect.width / 2,
            y: rect.top + rect.height / 2,
          },
        });
      }}
      onDragStart={({ active }) => setActiveId(String(active.id))}
      onDragCancel={() => setActiveId(null)}
      onDragEnd={({ over }) => {
        setActiveId(null);
        const target = props.lanes.find((l) => l.id === over?.id);
        if (source && active && target && props.canChange(active) && source !== target)
          props.onMove(toolsBoardDrop(active, source, target), active);
      }}
    >
      <div className="@container/board min-w-0 divide-y divide-border/70 overflow-hidden rounded-xl border border-border/70">
        {rows.map(({ lane, cards }) => (
          <LaneRow
            key={lane.id}
            lane={lane}
            cards={cards}
            searching={Boolean(props.search)}
            drop={
              active && source && source !== lane ? toolsBoardDrop(active, source, lane) : undefined
            }
            render={(card) => (
              <BoardCard
                key={card.id}
                board={props}
                lane={lane}
                card={card}
                servers={servers.filter(
                  (server) =>
                    (!lane.provider || server.providerInstanceId === lane.provider.instanceId) &&
                    (server.name === card.name ||
                      server.providerKey === card.name ||
                      (card.kind === "legacy" && server.serverId === card.server.id)),
                )}
              />
            )}
          />
        ))}
      </div>
      <DragOverlay className="pointer-events-none" dropAnimation={null}>
        {active ? (
          <div className="pointer-events-none truncate rounded-lg border border-ring bg-background p-3 text-sm font-medium shadow-md">
            {active.name}
          </div>
        ) : null}
      </DragOverlay>
    </DndContext>
  );
}
