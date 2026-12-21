import { runtimeStatePresentation } from "../mcp-management/providerPresentation";
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  pointerWithin,
  closestCenter,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type KeyboardCoordinateGetter,
} from "@dnd-kit/core";
import {
  toolsBoardDrop,
  toolsBoardBlockMessage,
  type ToolsBoardAction,
  type ToolsBoardCard,
  type ToolsBoardLane,
} from "@t3tools/client-runtime/tools-board";
import { type McpRuntimeServer, type EnvironmentId } from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react";
import { EllipsisIcon, GripVerticalIcon, LayersIcon, BoxIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { cn } from "~/lib/utils";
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
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { aggregateMcpRuntimeStatus } from "../mcp-management/mcpRuntimePresentation";
import { useRuntimeServers } from "./BoardRuntime";

export type Lane = ToolsBoardLane & { label: string };
type BoardProps = {
  environmentId: EnvironmentId;
  lanes: readonly Lane[];
  runtime: boolean;
  canChange: (card: ToolsBoardCard) => boolean;
  onDetails: (card: ToolsBoardCard) => void;
  onMove: (action: ToolsBoardAction) => void;
};

const stepLane: KeyboardCoordinateGetter = (event, { context, currentCoordinates }) => {
  const direction = event.code === "ArrowDown" ? 1 : event.code === "ArrowUp" ? -1 : 0;
  const { droppableRects, collisionRect, over } = context;
  if (!direction || !collisionRect) return;
  event.preventDefault();
  const rows = [...droppableRects.entries()].sort((a, b) => a[1].top - b[1].top);
  const current = rows.findIndex(([id]) => id === over?.id);
  const next = rows[current + direction]?.[1];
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

function LaneRow({ lane, children }: { lane: Lane; children: ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id: lane.id });
  return (
    <section
      ref={setNodeRef}
      aria-label={lane.label}
      className={cn(
        "min-w-0 space-y-2 rounded-xl border p-3",
        lane.id === "all" ? "border-primary/20 bg-primary/[0.04]" : "border-border/65 bg-muted/25",
        isOver && "bg-primary/10 ring-2 ring-ring",
      )}
    >
      <h3 className="flex items-center gap-2 text-sm font-medium">
        {lane.provider ? (
          <ProviderInstanceIcon
            driverKind={lane.provider.driver}
            displayName={lane.label}
            accentColor={lane.provider.accentColor}
            size="compact"
          />
        ) : lane.id === "all" ? (
          <LayersIcon className="size-4" />
        ) : (
          <BoxIcon className="size-4" />
        )}
        <span className="truncate">{lane.label}</span>
        <span className="ms-auto text-xs tabular-nums text-muted-foreground">
          {lane.cards.length}
        </span>
      </h3>
      {lane.cards.length ? (
        <div className="grid gap-2 [grid-template-columns:repeat(auto-fill,minmax(min(100%,12rem),1fr))]">
          {children}
        </div>
      ) : (
        <div className="rounded-lg border border-dashed py-3 text-center text-xs text-muted-foreground">
          <T>Drop here</T>
        </div>
      )}
    </section>
  );
}

function cardId(lane: Lane, card: ToolsBoardCard) {
  return JSON.stringify([lane.id, card.id]);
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
          : card.config.transport.type;
  const reason = card.blocked ? toolsBoardBlockMessage(card.blocked, m) : undefined;
  const off =
    (card.kind === "server" && !card.config.enabled) ||
    (card.kind === "skill" && !card.skill.enabled) ||
    (card.kind === "legacy" && !card.server.enabled) ||
    (card.kind === "file" && card.source.disabled);
  const moves = disabled
    ? []
    : board.lanes.flatMap((target) => {
        const action = toolsBoardDrop(card, lane, target);
        return action.kind === "blocked" ? [] : [{ target, action }];
      });
  return (
    <div
      ref={setNodeRef}
      className={cn(
        "flex items-center gap-1 rounded-lg border bg-background p-1.5 shadow-xs hover:border-foreground/30",
        isDragging && "opacity-30",
        card.kind === "file" && card.covered && "opacity-60",
      )}
    >
      {!disabled ? (
        <button
          type="button"
          ref={setActivatorNodeRef}
          {...attributes}
          {...listeners}
          aria-label={gt`Move ${{ name: card.name }}`}
          className="shrink-0 cursor-grab touch-none rounded py-2 text-muted-foreground/70 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring active:cursor-grabbing"
        >
          <GripVerticalIcon className="size-4" />
        </button>
      ) : null}
      <button
        type="button"
        className="min-w-0 flex-1 rounded px-1 py-1 text-start outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        onClick={() => board.onDetails(card)}
      >
        <span className="flex items-center gap-1.5 text-sm font-medium">
          {card.kind !== "skill" ? (
            <span
              aria-hidden
              className={cn(
                "size-1.5 shrink-0 rounded-full",
                off || status.tone === "gray"
                  ? "bg-muted-foreground/45"
                  : status.tone === "green"
                    ? "bg-success"
                    : status.tone === "orange"
                      ? "bg-warning"
                      : "bg-error",
              )}
            />
          ) : null}
          <span className="truncate">{card.name}</span>
          {servers.length ? (
            <span className="sr-only">
              {servers.map((server) => runtimeStatePresentation(server.state, m).label).join(", ")}
            </span>
          ) : null}
        </span>
        <span className="block truncate text-xs text-muted-foreground">
          {off ? gt`Disabled` : reason && card.blocked !== "covered" ? reason : subtitle}
        </span>
      </button>
      <Menu>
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
          {moves.length ? (
            <>
              <MenuSeparator />
              <MenuGroup>
                <MenuGroupLabel>
                  {card.kind === "file" || card.kind === "legacy" ? gt`Add to T3` : gt`Move to`}
                </MenuGroupLabel>
                {moves.map(({ target, action }) => (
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
      collisionDetection={(args) =>
        args.pointerCoordinates ? pointerWithin(args) : closestCenter(args)
      }
      onDragStart={({ active }) => setActiveId(String(active.id))}
      onDragCancel={() => setActiveId(null)}
      onDragEnd={({ over }) => {
        setActiveId(null);
        const target = props.lanes.find((l) => l.id === over?.id);
        if (source && active && target && props.canChange(active) && source !== target)
          props.onMove(toolsBoardDrop(active, source, target));
      }}
    >
      <div className="space-y-3">
        {props.lanes.map((lane) => (
          <LaneRow key={lane.id} lane={lane}>
            {lane.cards.map((card) => (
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
            ))}
          </LaneRow>
        ))}
      </div>
      <DragOverlay dropAnimation={null}>
        {active ? (
          <div className="truncate rounded-lg border border-ring bg-background p-3 text-sm font-medium shadow-md">
            {active.name}
          </div>
        ) : null}
      </DragOverlay>
    </DndContext>
  );
}
