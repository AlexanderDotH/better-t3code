import { type KnowledgeGraphPosition } from "@t3tools/client-runtime/knowledge-graph";
import {
  KnowledgeGraphNodeId,
  type ProjectIntelligenceEdge,
  type ProjectIntelligenceNode,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { MaximizeIcon, MinusIcon, PinIcon, PinOffIcon, PlusIcon } from "lucide-react";
import { useId, useRef, useState, type PointerEvent } from "react";
import { useInterfaceTranslator } from "../../hooks/useInterfaceTranslator";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import { Button } from "../ui/button";
import { useKnowledgeGraphLayout } from "./useKnowledgeGraphLayout";

type Position = KnowledgeGraphPosition;
const origin = { x: 0, y: 0, zoom: 1 };
function diagram(
  nodes: readonly ProjectIntelligenceNode[],
  edges: readonly ProjectIntelligenceEdge[],
) {
  // IDs in the worker are local slots. Project paths can exceed the old graph's ID limit.
  const ids = new Map(
    nodes.map((node, index) => [node.id, KnowledgeGraphNodeId.make(String(index))]),
  );
  return {
    ids,
    nodes: nodes.map((node) => ({ nodeId: ids.get(node.id)!, label: node.label.slice(0, 20) })),
    edges: edges.map((edge) => ({
      sourceNodeId: ids.get(edge.source)!,
      targetNodeId: ids.get(edge.target)!,
    })),
    width: Math.max(480, Math.ceil(Math.sqrt(nodes.length)) * 154),
    height: Math.max(300, Math.ceil(Math.sqrt(nodes.length)) * 98),
  };
}
interface Drag {
  pointerId: number;
  start: Position;
  anchor: Position;
  node?: string | undefined;
  moved: boolean;
}
function point(event: PointerEvent<SVGSVGElement>) {
  const matrix = event.currentTarget.getScreenCTM();
  return matrix
    ? new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse())
    : null;
}

export function ProjectIntelligenceCanvas({
  nodes,
  edges,
  selected,
  path,
  onSelect,
}: {
  nodes: readonly ProjectIntelligenceNode[];
  edges: readonly ProjectIntelligenceEdge[];
  selected?: string | undefined;
  path: ReadonlySet<ProjectIntelligenceEdge>;
  onSelect: (id: string) => void;
}) {
  const { message } = useInterfaceTranslator();
  const gt = useGT();
  const id = useId();
  const drag = useRef<Drag | null>(null);
  const [view, setView] = useState(origin);
  const [pins, setPins] = useState<ReadonlyMap<string, Position>>(() => new Map());
  const [restartToken, restart] = useState(0);
  const model = diagram(nodes, edges);
  const { width, height } = model;
  const pinned = new Map<KnowledgeGraphNodeId, Position>();
  for (const [node, position] of pins) {
    const slot = model.ids.get(node);
    if (slot !== undefined) pinned.set(slot, position);
  }
  const prefersReducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  const { positions } = useKnowledgeGraphLayout({
    ...model,
    pinned,
    prefersReducedMotion,
    restartToken,
  });
  const zoomBy = (factor: number) => {
    const zoom = Math.max(0.5, Math.min(5, view.zoom * factor));
    const k = zoom / view.zoom;
    setView({
      zoom,
      x: width / 2 - (width / 2 - view.x) * k,
      y: height / 2 - (height / 2 - view.y) * k,
    });
  };
  const zoomIn = message("knowledgeGraph.zoomIn");
  const zoomOut = message("knowledgeGraph.zoomOut");
  const reset = message("knowledgeGraph.resetView");
  const selectedPosition = selected ? positions.get(model.ids.get(selected)!) : undefined;
  const isPinned = !!selected && pins.has(selected);
  const togglePin = () => {
    if (!selected || !selectedPosition) return;
    const updated = new Map(pins);
    if (isPinned) updated.delete(selected);
    else updated.set(selected, selectedPosition);
    setPins(updated);
  };
  const hotNodes = new Set([...path].flatMap((edge) => [edge.source, edge.target]));
  return (
    <div className="relative min-h-60 overflow-hidden rounded-xl border border-border/70 bg-muted/15">
      <svg
        role="group"
        aria-label={message("knowledgeGraph.accessibility.canvas")}
        viewBox={`0 0 ${width} ${height}`}
        className="block h-[clamp(16rem,42dvh,34rem)] w-full touch-none cursor-grab select-none active:cursor-grabbing"
        onPointerDown={(event) => {
          if (event.button !== 0 || !event.isPrimary) return;
          const start = point(event);
          const node =
            event.target instanceof Element
              ? (event.target.closest("[data-graph-key]")?.getAttribute("data-graph-key") ??
                undefined)
              : undefined;
          const anchor = node ? positions.get(model.ids.get(node)!) : view;
          if (!start || !anchor) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          drag.current = { pointerId: event.pointerId, start, anchor, node, moved: false };
        }}
        onPointerMove={(event) => {
          const state = drag.current;
          if (!state || event.pointerId !== state.pointerId) return;
          const current = point(event);
          if (!current) return;
          const dx = current.x - state.start.x,
            dy = current.y - state.start.y;
          if (!state.moved && Math.hypot(dx, dy) < 4) return;
          state.moved = true;
          if (state.node) {
            const key = state.node;
            const position = {
              x: state.anchor.x + dx / view.zoom,
              y: state.anchor.y + dy / view.zoom,
            };
            setPins((currentPins) => new Map(currentPins).set(key, position));
          } else setView({ ...view, x: state.anchor.x + dx, y: state.anchor.y + dy });
        }}
        onPointerUp={(event) => {
          const state = drag.current;
          if (state?.pointerId !== event.pointerId) return;
          drag.current = null;
          if (!state.moved && state.node) onSelect(state.node);
        }}
        onLostPointerCapture={() => {
          drag.current = null;
        }}
        onPointerCancel={() => {
          drag.current = null;
        }}
      >
        <defs>
          <pattern id={id + "grid"} patternUnits="userSpaceOnUse" width="18" height="18">
            <circle cx="2" cy="2" r="0.9" fill="currentColor" opacity=".12" />
          </pattern>
          <marker
            id={id + "arrow"}
            viewBox="0 0 8 8"
            refX="7"
            refY="4"
            markerWidth="5"
            markerHeight="5"
            orient="auto-start-reverse"
          >
            <path d="M0 0 L8 4 L0 8Z" fill="context-stroke" />
          </marker>
        </defs>
        <rect width={width} height={height} fill={`url(#${id}grid)`} />
        <g transform={`translate(${view.x} ${view.y}) scale(${view.zoom})`}>
          {edges.map((edge) => {
            const start = positions.get(model.ids.get(edge.source)!);
            const end = positions.get(model.ids.get(edge.target)!);
            if (!start || !end || start === end) return null;
            const dx = end.x - start.x,
              dy = end.y - start.y;
            const trim = 1 / Math.max(1, Math.abs(dx) / 64, Math.abs(dy) / 16);
            const highlight = path.size
              ? path.has(edge)
              : selected === edge.source || selected === edge.target;
            return (
              <line
                key={JSON.stringify([edge.source, edge.kind, edge.target, edge.path, edge.line])}
                x1={start.x}
                y1={start.y}
                x2={end.x - trim * dx}
                y2={end.y - trim * dy}
                className={highlight ? "stroke-primary" : "stroke-muted-foreground/30"}
                strokeDasharray={
                  edge.provenance === "inferred" || edge.provenance === "semantic"
                    ? "4 3"
                    : undefined
                }
                strokeWidth={highlight ? 2.3 : 1.2}
                markerEnd={`url(#${id}arrow)`}
              />
            );
          })}
          {nodes.map((node) => {
            const location = positions.get(model.ids.get(node.id)!);
            if (!location) return null;
            const active = selected === node.id;
            const hot = active || hotNodes.has(node.id);
            const label =
              node.label.length > 18
                ? node.label.slice(0, 9) + "…" + node.label.slice(-8)
                : node.label;
            return (
              <g
                key={node.id}
                data-graph-key={node.id}
                role="button"
                aria-label={node.label}
                aria-pressed={active}
                tabIndex={0}
                transform={`translate(${location.x} ${location.y})`}
                className="group cursor-pointer outline-none"
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    onSelect(node.id);
                  }
                }}
                onClick={(event) => {
                  if (event.detail === 0) onSelect(node.id);
                }}
              >
                <title>{node.label}</title>
                <rect
                  x={-63}
                  y={-15}
                  width="126"
                  height="30"
                  rx="8"
                  strokeWidth={hot ? 2 : 1.2}
                  className={
                    (hot ? "fill-accent stroke-primary" : "fill-popover stroke-border") +
                    " group-hover:stroke-primary group-focus-visible:stroke-ring"
                  }
                />
                <circle
                  cx={-53}
                  r="3"
                  className={
                    node.freshness === "stale"
                      ? "fill-warning"
                      : node.changed
                        ? "fill-success"
                        : node.kind === "feature" || node.kind === "module"
                          ? "fill-primary"
                          : "fill-info"
                  }
                />
                <text
                  textAnchor="middle"
                  x={3}
                  y={3.5}
                  className="fill-foreground font-mono text-catalog-tag"
                >
                  {label}
                </text>
                {pins.has(node.id) ? (
                  <PinIcon
                    aria-hidden
                    x={49}
                    y={-20}
                    width="13"
                    height="13"
                    className="fill-background text-primary"
                  />
                ) : null}
              </g>
            );
          })}
        </g>
      </svg>
      <div className="absolute inset-x-2 bottom-2 flex items-center justify-between gap-2 pointer-events-none">
        {selectedPosition ? (
          <Button
            className="pointer-events-auto"
            size="xs"
            variant="outline"
            aria-pressed={isPinned}
            onClick={togglePin}
          >
            {isPinned ? <PinOffIcon /> : <PinIcon />}
            {isPinned ? gt`Unpin` : gt`Pin`}
          </Button>
        ) : null}
        <div className="pointer-events-auto ms-auto flex gap-1 rounded-lg border bg-background/90 p-0.5">
          <Button
            size="icon-xs"
            variant="ghost-muted"
            aria-label={zoomOut}
            disabled={view.zoom <= 0.5}
            onClick={() => zoomBy(1 / 1.3)}
          >
            <MinusIcon />
          </Button>
          <Button
            size="icon-xs"
            variant="ghost-muted"
            aria-label={reset}
            onClick={() => {
              setView(origin);
              setPins(new Map());
              restart(restartToken + 1);
            }}
          >
            <MaximizeIcon />
          </Button>
          <Button
            size="icon-xs"
            variant="ghost-muted"
            aria-label={zoomIn}
            disabled={view.zoom >= 5}
            onClick={() => zoomBy(1.3)}
          >
            <PlusIcon />
          </Button>
        </div>
      </div>
    </div>
  );
}
