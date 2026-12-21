import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { isListedThreadLineage, type ScopedThreadRef } from "@t3tools/contracts";
import { T } from "gt-react";
import { Columns2Icon, UngroupIcon } from "lucide-react";
import { type PointerEvent, useEffect, useEffectEvent, useRef } from "react";
import { create } from "zustand";
import { useThreadRouteRef } from "../../hooks/useThreadRouteTarget";
import { cn } from "../../lib/utils";
import { useSplitChat, type SplitGroup, type SplitSide } from "../../splitChat";
import { useQuietThreadShell } from "../../state/entities";
import { startSidebarDrag } from "../Sidebar.pointer";
import { endThreadContextDrag, moveThreadContextDrag } from "./threadContextDrag";

type Point = { x: number; y: number };
const useDrag = create<{
  source: ScopedThreadRef | null;
  side: SplitSide | null;
  detaching: boolean;
  overDetach: boolean;
}>(() => ({ source: null, side: null, detaching: false, overDetach: false }));

function splitTarget(point: Point, ref: ScopedThreadRef | null) {
  if (!ref) return null;
  const host = document.querySelector<HTMLElement>("[data-split-host]");
  if (!host || host.dataset.splitHost === scopedThreadKey(ref)) return null;
  const hit = document.elementFromPoint(point.x, point.y);
  if (!hit || !host.parentElement?.contains(hit) || hit.closest("[data-thread-context-drop]"))
    return null;
  const bounds = host.getBoundingClientRect();
  const fraction = (point.x - bounds.left) / bounds.width;
  const side = fraction < 0.25 ? "left" : fraction > 0.75 ? "right" : null;
  return { host, side } as const;
}

export function moveSplitDrag(point: Point, ref: ScopedThreadRef | null) {
  const match = splitTarget(point, ref);
  const old = useDrag.getState();
  const source = match ? ref : null;
  const side = match?.side ?? null;
  if (
    old.side !== side ||
    old.source?.threadId !== source?.threadId ||
    old.source?.environmentId !== source?.environmentId
  )
    useDrag.setState({ source, side });
}

const splitEvent = "t3-split-thread";
export function dropSplitDrag(point: Point, ref: ScopedThreadRef | null) {
  const target = splitTarget(point, ref);
  if (!target?.side || !ref) return false;
  target.host.dispatchEvent(new CustomEvent(splitEvent, { detail: { ref, side: target.side } }));
  return true;
}

export function endSplitDrag() {
  const state = useDrag.getState();
  if (!state.source && !state.detaching) return;
  useDrag.setState({ source: null, side: null, detaching: false, overDetach: false });
}

export function SplitDropTargets() {
  const current = useThreadRouteRef();
  const shell = useQuietThreadShell(current);
  const { pair } = useSplitChat();
  const { source, side } = useDrag();
  const host = useRef<HTMLDivElement>(null);
  const enabled =
    current &&
    shell &&
    isListedThreadLineage(shell.lineage) &&
    !shell.archivedAt &&
    !shell.deletedAt;
  const onDrop = useEffectEvent((event: Event) => {
    const { ref, side: placement } = (
      event as CustomEvent<{ ref: ScopedThreadRef; side: SplitSide }>
    ).detail;
    if (enabled) pair(ref, placement);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- bridges the sidebar pointer sensor to the mounted chat workspace
  useEffect(() => {
    const node = host.current;
    if (!node) return;
    const receive = (event: Event) => onDrop(event);
    node.addEventListener(splitEvent, receive);
    return () => node.removeEventListener(splitEvent, receive);
  }, []);
  return (
    <div
      ref={host}
      aria-hidden="true"
      data-split-host={enabled ? scopedThreadKey(current) : undefined}
      className="pointer-events-none absolute inset-0 z-40"
    >
      {enabled && source
        ? (["left", "right"] as const).map((edge) => (
            <div
              key={edge}
              data-split-drop={edge}
              className={cn(
                "absolute inset-y-2 flex items-center justify-center rounded-xl border border-dashed border-primary/40 bg-primary/5",
                edge === "left" ? "left-2" : "right-2",
                side === edge
                  ? "w-[calc(50%-0.75rem)] border-solid border-primary bg-primary/15"
                  : "w-[calc(25%-0.5rem)]",
              )}
            >
              <span className="flex items-center gap-2 rounded-lg border bg-popover px-3 py-2 text-sm text-popover-foreground shadow-sm">
                <Columns2Icon className="size-4" />
                {edge === "left" ? <T>Open on left</T> : <T>Open on right</T>}
              </span>
            </div>
          ))
        : null}
    </div>
  );
}

export function SplitDetachTarget() {
  const { detaching, overDetach } = useDrag();
  if (!detaching) return null;
  return (
    <div
      data-split-detach=""
      className={cn(
        "sticky top-0 z-20 mx-2 flex shrink-0 items-center justify-center gap-2 rounded-lg border border-dashed bg-sidebar p-3 text-sm",
        overDetach && "border-primary bg-accent",
      )}
    >
      <UngroupIcon className="size-4" />
      <T>Remove from tab group</T>
    </div>
  );
}

export function startSplitTabDrag(
  event: PointerEvent,
  group: SplitGroup,
  side: SplitSide,
  dissolve: (group: SplitGroup, keep: SplitSide) => void,
) {
  if (!event.isPrimary || event.button !== 0) return;
  const node = event.currentTarget;
  const title = node.getAttribute("data-split-title") ?? "";
  const over = (point: Point) =>
    Boolean(document.elementFromPoint(point.x, point.y)?.closest("[data-split-detach]"));
  startSidebarDrag(event, scopedThreadKey(group[side]), {
    onMove(point) {
      moveThreadContextDrag(point, { title, count: 1 });
      const overDetach = over(point);
      const old = useDrag.getState();
      if (!old.detaching || old.overDetach !== overDetach)
        useDrag.setState({ detaching: true, overDetach });
      return true;
    },
    onDrop(point) {
      if (node.isConnected && over(point)) dissolve(group, side);
      return true;
    },
    onFinish(started) {
      if (started) {
        endThreadContextDrag();
        endSplitDrag();
      }
    },
  });
}
