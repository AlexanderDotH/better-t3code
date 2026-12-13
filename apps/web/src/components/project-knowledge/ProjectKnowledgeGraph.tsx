import {
  knowledgeNeighbours,
  knowledgePath,
} from "@t3tools/client-runtime/state/project-knowledge";
import type {
  EnvironmentId,
  ProjectKnowledgeGraphEdge,
  ProjectKnowledgeGraphNode,
  ProjectKnowledgeGraphResult,
  ProjectKnowledgeScope,
} from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react";
import {
  ArrowLeftIcon,
  ArrowUpRightIcon,
  ChevronRightIcon,
  FileCode2Icon,
  FocusIcon,
  HashIcon,
  LinkIcon,
  Maximize2Icon,
  MessageSquarePlusIcon,
  NetworkIcon,
  RefreshCwIcon,
  RouteIcon,
  StickyNoteIcon,
  XIcon,
} from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";

import { cn } from "../../lib/utils";
import { projectKnowledgeEnvironment } from "../../state/projectKnowledge";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Dialog, DialogPopup, DialogTitle } from "../ui/dialog";
import { IconAction, PanelLoading, PanelMessage } from "./ProjectKnowledgeNotes";
import {
  chatReference,
  knowledgeLayout,
  parentDirectory,
  projectKnowledgeErrorText,
} from "./projectKnowledge.logic";
import { useProjectKnowledgeQuery } from "./useProjectKnowledgeQuery";
import "./ProjectKnowledgeGraph.css";

interface GraphProps {
  environmentId: EnvironmentId;
  scope: ProjectKnowledgeScope;
  query: string;
  folder: string | null;
  revision: number;
  onOpenSource(path: string, line: number | null): void;
  onAddContext?: ((value: string) => void) | undefined;
  onAddNote: ((path: string) => void) | undefined;
  onConnect: ((terms: string[], paths: string[]) => void) | undefined;
  onRefresh(): void;
}

export function ProjectKnowledgeGraph(props: GraphProps) {
  const gt = useGT();
  const m = useMessages();
  const [file, setFile] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [selection, setSelection] = useState<string | null>(null);
  const [routeFrom, setRouteFrom] = useState<string | null>(null);
  const result = useProjectKnowledgeQuery(
    projectKnowledgeEnvironment.graph,
    {
      environmentId: props.environmentId,
      input: {
        scope: props.scope,
        ...(props.folder ? { path: props.folder } : {}),
        ...(file ? { file } : props.query ? { query: props.query } : {}),
      },
    },
    props.revision,
  );
  const graph = result.data;
  const focus = (next: string | null) => {
    setFile(next);
    setRouteFrom(null);
    setSelection(next ? "file:" + next : null);
  };
  const toolbar = (
    <div className="flex min-w-0 items-center gap-1 px-2 py-1.5">
      {file ? (
        <IconAction label={gt`Back`} onClick={() => focus(null)}>
          <ArrowLeftIcon />
        </IconAction>
      ) : (
        <NetworkIcon className="mx-1 size-4 text-muted-foreground" />
      )}
      <span className="min-w-0 flex-1 truncate text-xs font-medium">
        {file || props.query || gt`Project overview`}
      </span>
      <IconAction label={gt`Refresh`} onClick={props.onRefresh}>
        <RefreshCwIcon className={result.pending ? "opacity-50" : ""} />
      </IconAction>
      {!expanded && (
        <IconAction label={gt`Expand`} onClick={() => setExpanded(true)}>
          <Maximize2Icon />
        </IconAction>
      )}
    </div>
  );
  const view = result.error ? (
    <PanelMessage>{projectKnowledgeErrorText(result.error, m)}</PanelMessage>
  ) : !graph || result.pending ? (
    <PanelLoading />
  ) : !graph.nodes.length ? (
    <PanelMessage>
      <T>Nothing found</T>
    </PanelMessage>
  ) : (
    <GraphExplorer
      graph={graph}
      expanded={expanded}
      selection={selection}
      routeFrom={routeFrom}
      select={setSelection}
      route={setRouteFrom}
      focus={focus}
      onConnect={
        props.onConnect
          ? (terms, paths) => {
              setExpanded(false);
              props.onConnect?.(terms, paths);
            }
          : undefined
      }
      onOpenSource={(path, line) => {
        setExpanded(false);
        props.onOpenSource(path, line);
      }}
      onAddContext={
        props.onAddContext
          ? (value) => {
              setExpanded(false);
              props.onAddContext?.(value);
            }
          : undefined
      }
      onAddNote={
        props.onAddNote
          ? (path) => {
              setExpanded(false);
              props.onAddNote?.(path);
            }
          : undefined
      }
    />
  );
  return (
    <div className="flex min-h-0 flex-1 flex-col" aria-busy={result.pending}>
      {!expanded && (
        <>
          {toolbar}
          {view}
        </>
      )}
      <Dialog open={expanded} onOpenChange={setExpanded}>
        <DialogPopup className="h-[min(88dvh,52rem)] max-w-6xl overflow-hidden">
          <DialogTitle className="sr-only">
            <T>Project knowledge</T>
          </DialogTitle>
          <div className="py-1 pe-10">{toolbar}</div>
          {expanded && view}
        </DialogPopup>
      </Dialog>
    </div>
  );
}

interface ExplorerProps extends Pick<
  GraphProps,
  "onOpenSource" | "onAddNote" | "onAddContext" | "onConnect"
> {
  graph: ProjectKnowledgeGraphResult;
  expanded: boolean;
  selection: string | null;
  routeFrom: string | null;
  select(id: string | null): void;
  route(id: string | null): void;
  focus(path: string): void;
}

function GraphExplorer(props: ExplorerProps) {
  const gt = useGT();
  const { graph, expanded } = props;
  const { keywords, files, height, y } = knowledgeLayout(graph);
  const nodes = new Map(graph.nodes.map((node) => [node.id, node]));
  const selected = nodes.get(props.selection ?? "") ?? graph.nodes[0]!;
  const board = useRef<HTMLDivElement>(null);
  const selectedTop = y.get(selected.id) ?? 0;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reveal nodes selected in the inspector without scrolling the surrounding chat
  useLayoutEffect(() => {
    const viewport = board.current;
    if (!viewport) return;
    if (
      selectedTop < viewport.scrollTop + 22 ||
      selectedTop > viewport.scrollTop + viewport.clientHeight - 22
    ) {
      viewport.scrollTop = selectedTop - viewport.clientHeight / 2;
    }
  }, [selectedTop]);
  const from = nodes.get(props.routeFrom ?? "");
  const comparing = from && from.id !== selected.id;
  const path = comparing ? knowledgePath(graph, from.id, selected.id) : [];
  const neighbours = knowledgeNeighbours(graph, selected.id);
  const direct = new Set(neighbours.map((n) => n.other.id));
  const related = new Set<string>();
  if (selected.kind === "keyword") {
    for (const edge of graph.edges) {
      if (
        edge.kind !== "import" &&
        edge.kind !== "related" &&
        direct.has(edge.target) &&
        edge.source !== selected.id
      )
        related.add(edge.source);
    }
  }
  const alongPath = (edge: ProjectKnowledgeGraphEdge) =>
    path.some(
      (id, i) =>
        (id === edge.source && path[i + 1] === edge.target) ||
        (id === edge.target && path[i + 1] === edge.source),
    );
  const edgeActive = (edge: ProjectKnowledgeGraphEdge) =>
    comparing ? alongPath(edge) : edge.target === selected.id || edge.source === selected.id;
  const choose = (id: string) => props.select(id);
  const evidenceLabels = {
    name: gt`File path`,
    symbol: gt`Declaration`,
    mention: gt`Mention`,
    note: gt`Note`,
    import: gt`Imports`,
    related: gt`Note`,
  };
  const nodeButton = (node: ProjectKnowledgeGraphNode) => {
    const keyword = node.kind === "keyword";
    const directory =
      node.path &&
      (expanded || files.some((other) => other.id !== node.id && other.label === node.label))
        ? parentDirectory(node.path)
        : "";
    const active = selected.id === node.id || from?.id === node.id;
    const highlighted = comparing ? path.includes(node.id) : direct.has(node.id);
    return (
      <SharedTooltipTrigger
        key={node.id}
        label={node.path ?? node.label}
        render={
          <button
            type="button"
            data-knowledge-node=""
            data-kind={node.kind}
            data-level={
              active
                ? "active"
                : highlighted
                  ? "linked"
                  : !comparing && related.has(node.id)
                    ? "related"
                    : "rest"
            }
            aria-pressed={active}
            aria-label={node.path ?? node.label}
            style={{ top: y.get(node.id) }}
            onClick={() => choose(node.id)}
          />
        }
      >
        {keyword ? <HashIcon aria-hidden /> : <FileCode2Icon aria-hidden />}
        <span className="flex min-w-0 flex-col text-left leading-tight">
          <span className="truncate">{node.label}</span>
          {directory && (
            <span className="truncate text-3xs text-muted-foreground" dir="rtl">
              <bdi dir="ltr">{directory}</bdi>
            </span>
          )}
        </span>
      </SharedTooltipTrigger>
    );
  };
  const activeEdges = graph.edges.filter(edgeActive);
  const context = activeEdges
    .map((edge) => {
      const a = nodes.get(edge.source)!;
      const b = nodes.get(edge.target)!;
      if (edge.kind === "related")
        return `#${a.label} ↔ #${b.label} (${evidenceLabels.note} · ${edge.evidence})`;
      const file = edge.kind === "import" ? a : b;
      return edge.kind === "import"
        ? `${chatReference(file.path!, edge.line ?? null)} → ${b.path}`
        : `${a.label} → ${chatReference(file.path!, edge.line ?? null)} (${evidenceLabels[edge.kind]}${edge.evidence ? " · " + edge.evidence : ""})`;
    })
    .join("\n");
  const lines = comparing
    ? path
        .slice(1)
        .map((id, i) => knowledgeNeighbours(graph, path[i]!).find((n) => n.other.id === id)!)
    : neighbours;
  return (
    <div
      className={cn(
        "flex min-h-0 flex-1 flex-col border-t border-border/70",
        expanded && "md:flex-row",
      )}
    >
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="flex items-center justify-between px-3 py-2 text-xs text-muted-foreground">
          <span className="flex items-center gap-1.5">
            <HashIcon aria-hidden className="size-3.5 text-primary" />
            <T>Keywords</T> · {keywords.length}
          </span>
          <span className="flex items-center gap-1.5">
            <FileCode2Icon aria-hidden className="size-3.5 text-diff-addition" />
            <T>Files</T> · {files.length}
          </span>
        </div>
        <div
          ref={board}
          data-knowledge-board=""
          data-expanded={expanded}
          className="scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto overscroll-contain"
        >
          <div className="relative mx-auto max-w-3xl" style={{ height }}>
            <svg
              className="pointer-events-none absolute inset-0 size-full"
              viewBox={`0 0 1000 ${height}`}
              preserveAspectRatio="none"
              aria-hidden
            >
              {graph.edges
                .toSorted((a, b) => Number(edgeActive(a)) - Number(edgeActive(b)))
                .map((edge) => {
                  const start = y.get(edge.source)!;
                  const end = y.get(edge.target)!;
                  const imported = edge.kind === "import";
                  const offset = 945 + Math.min(50, 14 + Math.abs(end - start) * 0.1);
                  const d =
                    edge.kind === "related"
                      ? `M340 ${start} C495 ${start} 495 ${end} 340 ${end}`
                      : imported
                        ? `M945 ${start} C${offset} ${start} ${offset} ${end} 945 ${end}`
                        : `M340 ${start} C455 ${start} 415 ${end} 530 ${end}`;
                  return (
                    <path
                      key={edge.source + "|" + edge.target}
                      d={d}
                      fill="none"
                      vectorEffect="non-scaling-stroke"
                      data-edge={edge.kind}
                      data-active={edgeActive(edge)}
                      strokeDasharray={
                        edge.kind === "note" || edge.kind === "related" ? "4 3" : undefined
                      }
                    />
                  );
                })}
            </svg>
            {keywords.map(nodeButton)}
            {files.map(nodeButton)}
          </div>
        </div>
        {graph.truncated && (
          <div className="px-3 py-1.5 text-2xs text-muted-foreground">
            <T>Showing a selection. Search to narrow the graph.</T>
          </div>
        )}
      </div>
      <div
        key={selected.id}
        className={cn(
          "max-h-[42%] min-h-0 overflow-y-auto border-t border-border/70 bg-card/40",
          expanded && "md:max-h-none md:w-80 md:border-s md:border-t-0",
        )}
      >
        <div className="flex flex-col gap-2 p-3">
          <div className="flex min-w-0 items-center gap-1">
            <span className="min-w-0 flex-1 truncate text-sm font-medium">
              {selected.kind === "keyword" ? "#" : ""}
              {selected.label}
            </span>
            <IconAction
              label={from ? gt`Cancel` : gt`Find a connection`}
              onClick={() => props.route(from ? null : selected.id)}
            >
              {from ? <XIcon /> : <RouteIcon />}
            </IconAction>
            {props.onConnect && (comparing || !selected.path) && (
              <IconAction
                label={gt`Connect`}
                onClick={() => {
                  const ends = comparing ? [from, selected] : [selected];
                  props.onConnect?.(
                    ends.filter((n) => !n.path).map((n) => n.label),
                    ends.flatMap((n) => (n.path ? [n.path] : [])),
                  );
                }}
              >
                <LinkIcon />
              </IconAction>
            )}
            {selected.path && (
              <>
                <IconAction label={gt`Explore file`} onClick={() => props.focus(selected.path!)}>
                  <FocusIcon />
                </IconAction>
                {props.onAddNote && (
                  <IconAction
                    label={gt`Add note`}
                    onClick={() => props.onAddNote?.(selected.path!)}
                  >
                    <StickyNoteIcon />
                  </IconAction>
                )}
              </>
            )}
            {props.onAddContext && context && (
              <IconAction label={gt`Add to chat`} onClick={() => props.onAddContext?.(context)}>
                <MessageSquarePlusIcon />
              </IconAction>
            )}
          </div>
          {selected.path && (
            <button
              className="flex items-center gap-1 text-start font-mono text-2xs wrap-anywhere text-muted-foreground hover:text-foreground"
              type="button"
              onClick={() => props.onOpenSource(selected.path!, null)}
            >
              {selected.path}
              <ArrowUpRightIcon className="size-3 shrink-0" />
            </button>
          )}
          {from && (
            <div role="status" className="text-xs text-primary">
              {!comparing
                ? gt`Select a second node.`
                : path.length
                  ? path.map((id) => nodes.get(id)?.label).join(" → ")
                  : gt`No connection in this selection.`}
            </div>
          )}
          {!from && related.size > 0 && (
            <div className="flex flex-wrap gap-1">
              <span className="w-full text-2xs text-muted-foreground">
                <T>Shared files with</T>
              </span>
              {[...related].map((id) => (
                <Button
                  key={id}
                  size="xs"
                  variant="outline"
                  onClick={() => {
                    props.route(selected.id);
                    choose(id);
                  }}
                >
                  #{nodes.get(id)?.label}
                </Button>
              ))}
            </div>
          )}
          {lines.map(({ other, edge, file, incoming }) => {
            const reason =
              edge.kind === "import" && incoming ? gt`Imported by` : evidenceLabels[edge.kind];
            return (
              <div
                key={edge.source + "|" + edge.target}
                className="flex min-w-0 items-center gap-1"
              >
                <button
                  type="button"
                  onClick={() => choose(other.id)}
                  className="flex min-w-0 flex-1 items-center gap-2 rounded-md p-1 text-start hover:bg-accent"
                >
                  <ChevronRightIcon className="size-3 shrink-0 text-muted-foreground" />
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate text-xs">{other.label}</span>
                    <span className="truncate text-2xs text-muted-foreground">
                      {[reason, edge.evidence, other.path && parentDirectory(other.path)]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </span>
                </button>
                {file && (
                  <Button
                    size="xs"
                    variant="ghost-muted"
                    aria-label={
                      edge.line
                        ? gt`Open ${{ path: file }} at line ${{ line: edge.line }}`
                        : gt`Open ${{ path: file }}`
                    }
                    onClick={() => props.onOpenSource(file, edge.line ?? null)}
                  >
                    {edge.line && <span className="font-mono text-2xs">{edge.line}</span>}
                    <ArrowUpRightIcon />
                  </Button>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
