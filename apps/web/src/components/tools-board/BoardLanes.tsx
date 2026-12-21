import { runtimeStatePresentation } from "../mcp-management/providerPresentation";
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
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
  ChevronLeftIcon,
  ChevronRightIcon,
  CopyIcon,
  EllipsisIcon,
  GripVerticalIcon,
  LayersIcon,
  BoxIcon,
} from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { observeResize } from "~/lib/observeResize";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { cn } from "~/lib/utils";
import { McpServerIcon } from "../McpServerIcon";
import { Button } from "../ui/button";
import {
  Menu,
  MenuTrigger,
  MenuPopup,
  MenuItem,
  MenuGroupLabel,
  MenuGroup,
  MenuSeparator,
} from "../ui/menu";
import { normalizeProviderAccentColor } from "@t3tools/client-runtime/state/provider-instance-display";
import { ProviderInstanceIcon, providerLogoColor } from "../chat/ProviderInstanceIcon";
import { PROVIDER_PRESENTATION } from "../usage/usageProviders";
import { aggregateMcpRuntimeStatus } from "../mcp-management/mcpRuntimePresentation";
import { useRuntimeServers } from "./BoardRuntime";

export type Lane = ToolsBoardLane & { label: string };
type BoardProps = {
  environmentId: EnvironmentId;
  lanes: readonly Lane[];
  runtime: boolean;
  icons: Readonly<Record<string, string>>;
  canChange: (card: ToolsBoardCard) => boolean;
  onDetails: (card: ToolsBoardCard) => void;
  onMove: (action: ToolsBoardAction) => void;
};

const stepLane: KeyboardCoordinateGetter = (event, { context, currentCoordinates }) => {
  const direction = event.code === "ArrowRight" ? 1 : event.code === "ArrowLeft" ? -1 : 0;
  const { droppableRects, collisionRect, over } = context;
  if (!direction || !collisionRect) return;
  event.preventDefault();
  const rows = [...droppableRects.entries()];
  const current = rows.findIndex(([id]) => id === over?.id);
  const next = rows[current + direction]?.[1];
  if (!next) return;
  return {
    x:
      currentCoordinates.x +
      next.left +
      next.width / 2 -
      collisionRect.left -
      collisionRect.width / 2,
    y: currentCoordinates.y,
  };
};

const providerColors = new Map(
  Object.values(PROVIDER_PRESENTATION).map(({ driverKind, color }) => [driverKind, color]),
);

function LaneColumn({ lane, render }: { lane: Lane; render: (card: ToolsBoardCard) => ReactNode }) {
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  const covered = lane.cards.filter((card) => card.kind === "file" && card.covered);
  const primary = lane.cards.filter((card) => card.kind !== "file" || !card.covered);
  const { setNodeRef, isOver } = useDroppable({ id: lane.id });
  const color = lane.provider
    ? (normalizeProviderAccentColor(lane.provider.accentColor) ??
      providerLogoColor(lane.provider.driver) ??
      providerColors.get(lane.provider.driver))
    : undefined;
  return (
    <section
      ref={setNodeRef}
      data-board-lane={lane.id}
      style={
        color && !isOver
          ? { borderColor: `color-mix(in srgb, ${color} 68%, var(--border))` }
          : undefined
      }
      aria-label={lane.label}
      className={cn(
        "relative isolate flex max-h-[min(60dvh,38rem)] min-h-56 w-48 shrink-0 flex-col rounded-xl border bg-background p-2 before:pointer-events-none before:absolute before:inset-0 before:rounded-[inherit]",
        lane.id === "all"
          ? "border-primary/25 before:bg-primary/[0.04]"
          : "border-border/65 before:bg-muted/25",
        lane.id === "disabled" &&
          "@min-[38rem]/board:sticky @min-[38rem]/board:start-0 @min-[38rem]/board:z-10",
        lane.id === "all" &&
          "@min-[38rem]/board:sticky @min-[38rem]/board:start-50 @min-[38rem]/board:z-10 @min-[38rem]/board:after:absolute @min-[38rem]/board:after:-inset-y-px @min-[38rem]/board:after:-start-2.25 @min-[38rem]/board:after:w-2 @min-[38rem]/board:after:bg-background",
        isOver && "border-ring before:bg-primary/10 ring-1 ring-inset ring-ring",
      )}
    >
      <h3 className="relative flex items-center gap-1.5 px-1 pt-0.5 pb-2.5 text-sm font-medium">
        {lane.provider ? (
          <ProviderInstanceIcon
            driverKind={lane.provider.driver}
            displayName={lane.label}
            accentColor={lane.provider.accentColor}
            size="compact"
          />
        ) : lane.id === "all" ? (
          <LayersIcon className="size-4 shrink-0 text-primary" />
        ) : lane.id === "disabled" ? (
          <BanIcon className="size-4 shrink-0 text-muted-foreground" />
        ) : (
          <BoxIcon className="size-4" />
        )}
        <SharedTooltipTrigger render={<span className="truncate" />} label={lane.label}>
          {lane.label}
        </SharedTooltipTrigger>
        <span className="ms-auto text-xs tabular-nums text-muted-foreground">{primary.length}</span>
      </h3>
      <div className="relative space-y-1.5 overflow-y-auto overscroll-contain [scrollbar-width:thin]">
        {primary.length ? (
          primary.map(render)
        ) : (
          <div className="rounded-lg border border-dashed py-3 text-center text-xs text-muted-foreground">
            <T>Drop here</T>
          </div>
        )}
        {covered.length ? (
          <>
            <button
              type="button"
              className="flex w-full items-center gap-1 rounded-md py-1 text-start text-xs text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              aria-expanded={expanded}
              onClick={() => setExpanded(!expanded)}
            >
              <ChevronRightIcon className={cn("size-3 shrink-0", expanded && "rotate-90")} />
              <span className="truncate">{gt`Covered by T3`}</span>
              <span className="ms-auto pe-1 tabular-nums">{covered.length}</span>
            </button>
            {expanded ? covered.map(render) : null}
          </>
        ) : null}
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
  const off =
    (card.kind === "server" && !card.config.enabled) ||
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
      onContextMenu={(event) => {
        event.preventDefault();
        setMenuOpen(true);
      }}
      className={cn(
        "flex items-center gap-0.5 rounded-lg border bg-background px-1 py-1.5 shadow-xs hover:border-foreground/30",
        override && lane.provider && "border-primary/30",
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
            <MenuItem onClick={() => board.onMove(toolsBoardDuplicate(card))}>
              <CopyIcon />
              <T>Duplicate</T>
            </MenuItem>
          ) : null}
          {disable ? (
            <MenuItem onClick={() => board.onMove(disable.action)}>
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
                  <MenuItem key={target.id} onClick={() => board.onMove(action)}>
                    {target.label}
                  </MenuItem>
                ))}
              </MenuGroup>
            </>
          ) : null}
        </MenuPopup>
      </Menu>
    </div>
  );
}

export function BoardLanes(props: BoardProps) {
  const gt = useGT();
  const scroller = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ left: false, right: false });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- observe the native scroll bounds and translate vertical wheel deltas on platforms that leave Shift to the app.
  useEffect(() => {
    const node = scroller.current;
    if (!node || !props.lanes.length) return;
    const measure = () => {
      const left = node.scrollLeft > 1;
      const right = node.scrollLeft + node.clientWidth < node.scrollWidth - 1;
      setEdges((old) => (old.left === left && old.right === right ? old : { left, right }));
    };
    const wheel = (event: WheelEvent) => {
      if (!event.shiftKey || event.deltaX || !event.deltaY || node.scrollWidth <= node.clientWidth)
        return;
      event.preventDefault();
      node.scrollLeft += event.deltaY * (event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1);
    };
    const resize = observeResize(node, measure);
    node.addEventListener("scroll", measure);
    node.addEventListener("wheel", wheel, { passive: false });
    measure();
    return () => {
      resize();
      node.removeEventListener("scroll", measure);
      node.removeEventListener("wheel", wheel);
    };
  }, [props.lanes.length]);
  const scroll = (direction: number) => {
    const node = scroller.current;
    if (!node?.firstElementChild) return;
    const step =
      node.firstElementChild.getBoundingClientRect().width +
      parseFloat(getComputedStyle(node).columnGap);
    node.scrollBy({ left: direction * step, behavior: "smooth" });
  };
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
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={(args) => {
        const point = args.pointerCoordinates;
        if (!point) return closestCenter(args);
        // A scrolled column can be behind a sticky one. The browser knows which one is visible.
        const id = document
          .elementFromPoint(point.x, point.y)
          ?.closest<HTMLElement>("[data-board-lane]")?.dataset.boardLane;
        return id ? [{ id }] : [];
      }}
      onDragStart={({ active }) => setActiveId(String(active.id))}
      onDragCancel={() => setActiveId(null)}
      onDragEnd={({ over }) => {
        setActiveId(null);
        const target = props.lanes.find((l) => l.id === over?.id);
        if (source && active && target && props.canChange(active) && source !== target)
          props.onMove(toolsBoardDrop(active, source, target));
      }}
    >
      <div className="@container/board min-w-0">
        <div
          ref={scroller}
          className="isolate flex gap-2 overflow-x-auto overscroll-x-contain pb-2 [scrollbar-width:thin] @min-[38rem]/board:scroll-ps-100"
        >
          {props.lanes.map((lane) => (
            <LaneColumn
              key={lane.id}
              lane={lane}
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
        {edges.left || edges.right ? (
          <div className="flex items-center justify-between gap-2 pt-1.5">
            <span className="text-xs text-muted-foreground">
              <T>Shift + scroll to move sideways</T>
            </span>
            <div className="flex gap-1">
              <Button
                size="icon-xs"
                variant="outline"
                aria-label={gt`Scroll left`}
                disabled={!edges.left}
                onClick={() => scroll(-1)}
              >
                <ChevronLeftIcon />
              </Button>
              <Button
                size="icon-xs"
                variant="outline"
                aria-label={gt`Scroll right`}
                disabled={!edges.right}
                onClick={() => scroll(1)}
              >
                <ChevronRightIcon />
              </Button>
            </div>
          </div>
        ) : null}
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
