import { type ProjectIndexClientApi } from "@t3tools/client-runtime/project-indexing";
import {
  type EnvironmentId,
  type ProjectIndexScopeInput,
  type ProjectIndexStatusV1,
  type ProjectIntelligenceGraph,
  type ProjectIntelligenceNode,
  resolveProjectIndexSettings,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  ChevronRightIcon,
  RotateCwIcon,
  SearchIcon,
  SlidersHorizontalIcon,
} from "lucide-react";
import { useState } from "react";

import { useInterfaceTranslator } from "../../hooks/useInterfaceTranslator";
import { useProjectIndexQuery } from "../project-indexing/ProjectIndexEntityBrowser";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { NativeSelect } from "../ui/select";
import { ProjectIntelligenceCanvas } from "./ProjectIntelligenceCanvas";
import {
  contextReference,
  dependencies,
  distinct,
  graphRequest,
  initialFilters,
  initialLocation,
  sourceLabel,
  tracePath,
  visibleGraph,
  type GraphFilters,
  type GraphLocation,
  type Perspective,
} from "./projectIntelligence";

interface GraphActions {
  readonly onOpenSource: (path: string, line: number | null) => void;
  readonly onAddContext?: ((value: string) => void) | undefined;
}

export interface ProjectIntelligencePanelProps extends GraphActions {
  readonly api: ProjectIndexClientApi;
  readonly environmentId: EnvironmentId;
  readonly scope: ProjectIndexScopeInput;
  readonly status: ProjectIndexStatusV1;
  readonly invalidationEpoch: number;
  readonly currentTask: string;
  readonly onReindex?: (() => void) | undefined;
  readonly onRefresh: () => void;
}

const modes: Perspective[] = [
  "architecture",
  "feature",
  "overview",
  "trace",
  "impact",
  "tests",
  "history",
  "changes",
  "task",
];
function GraphFilterControls({
  graph,
  filters,
  setFilters,
}: {
  graph: ProjectIntelligenceGraph;
  filters: GraphFilters;
  setFilters: (next: GraphFilters) => void;
}) {
  const gt = useGT();
  const { message } = useInterfaceTranslator();
  const languages = distinct(graph.nodes.map((node) => node.language));
  const kinds = distinct(graph.edges.map((edge) => edge.kind));
  return (
    <div className="grid grid-cols-2 gap-2 rounded-lg border p-2 text-xs">
      <NativeSelect
        size="xs"
        aria-label={gt`Language`}
        value={filters.language}
        onChange={(e) => setFilters({ ...filters, language: e.target.value })}
      >
        <option value="">{gt`Language`}</option>
        {languages.map((value) => (
          <option key={value} value={value}>
            {value}
          </option>
        ))}
      </NativeSelect>
      <NativeSelect
        size="xs"
        aria-label={message("knowledgeGraph.relationships")}
        value={filters.relationship}
        onChange={(e) => setFilters({ ...filters, relationship: e.target.value })}
      >
        <option value="">{message("knowledgeGraph.relationships")}</option>
        {kinds.map((value) => (
          <option key={value} value={value}>
            {value}
          </option>
        ))}
      </NativeSelect>
      <NativeSelect
        size="xs"
        aria-label={message("knowledgeGraph.confidence")}
        value={filters.confidence}
        onChange={(e) => setFilters({ ...filters, confidence: Number(e.target.value) })}
      >
        <option value={0}>{message("knowledgeGraph.confidence")}</option>
        {[0.5, 0.75, 0.9, 1].map((value) => (
          <option key={value} value={value}>
            ≥ {value * 100}%
          </option>
        ))}
      </NativeSelect>
      <NativeSelect
        size="xs"
        aria-label={gt`Freshness`}
        value={filters.freshness}
        onChange={(e) => setFilters({ ...filters, freshness: e.target.value })}
      >
        <option value="">{gt`Freshness`}</option>
        {(["current", "stale", "unknown"] as const).map((value) => (
          <option key={value} value={value}>
            {message(`projectIndexing.freshness.${value}`)}
          </option>
        ))}
      </NativeSelect>
      <div className="col-span-2 flex justify-end">
        <Button
          size="xs"
          variant="ghost-muted"
          onClick={() => setFilters(initialFilters)}
        >{gt`Reset`}</Button>
      </div>
    </div>
  );
}

function GraphData({
  graph,
  location,
  go,
  onOpenSource,
  onAddContext,
}: GraphActions & {
  graph: ProjectIntelligenceGraph;
  location: GraphLocation;
  go: (location: GraphLocation) => void;
}) {
  const gt = useGT();
  const { message, number } = useInterfaceTranslator();
  const [filters, setFilters] = useState(initialFilters);
  const [showFilters, setShowFilters] = useState(false);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set());
  const selected = graph.nodes.find((node) => node.id === location.selected);
  const byId = new Map(graph.nodes.map((node) => [node.id, node]));
  const scoped =
    location.view === "overview" &&
    graph.mode !== "lightweight" &&
    !location.query &&
    !location.references
      ? { ...graph, edges: graph.edges.filter((edge) => dependencies.has(edge.kind)) }
      : graph;
  const visible = visibleGraph(scoped, selected?.id, filters, collapsed);
  const path = tracePath(visible.edges, location.focus, location.target);
  const provenance = {
    compiler: message("projectIndexing.provenance.compiler"),
    static: message("knowledgeGraph.provenance.deterministic"),
    observed: gt`Observed`,
    inferred: gt`Inferred`,
    semantic: message("knowledgeGraph.provenance.semantic"),
  };
  const evidence = (
    item: Pick<ProjectIntelligenceNode, "freshness" | "confidence" | "provenance">,
  ) =>
    [
      provenance[item.provenance],
      number(item.confidence, { style: "percent", maximumFractionDigits: 0 }),
      message(`projectIndexing.freshness.${item.freshness}`),
    ].join(" · ");
  const inspect = (id: string) => {
    if (id !== selected?.id) go({ ...location, selected: id });
  };
  const explore = (
    node: ProjectIntelligenceNode,
    view: Perspective,
    references = false,
    target?: string,
  ) => {
    const focus = node.id.length <= 512 && node.id === node.id.trim() ? node.id : undefined;
    go({
      view,
      selected: node.id,
      focus,
      references,
      target,
      ref: location.ref,
      query: focus ? "" : (node.path ?? node.label),
    });
  };
  const relations = selected
    ? graph.edges.filter((edge) => edge.source === selected.id || edge.target === selected.id)
    : [];
  const related = visible.edges.filter(
    (edge) => edge.source === selected?.id || edge.target === selected?.id,
  );
  const reference = selected ? contextReference(selected, relations) : "";
  return (
    <section className="@container/graph space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-1">
        <span className="text-xs text-muted-foreground" aria-live="polite">
          {message("projectIndexing.graphCount", {
            entities: number(visible.nodes.length),
            relationships: number(visible.edges.length),
          })}
        </span>
        <div className="flex items-center gap-1">
          {selected && (
            <Button
              size="xs"
              variant="ghost-muted"
              aria-pressed={filters.isolated}
              onClick={() => setFilters({ ...filters, isolated: !filters.isolated })}
            >
              {filters.isolated ? gt`Show all` : gt`Isolate`}
            </Button>
          )}
          <Button
            size="icon-xs"
            variant="ghost-muted"
            aria-expanded={showFilters}
            aria-label={gt`Filters`}
            onClick={() => setShowFilters(!showFilters)}
          >
            <SlidersHorizontalIcon />
          </Button>
        </div>
      </div>
      {showFilters && (
        <GraphFilterControls graph={scoped} filters={filters} setFilters={setFilters} />
      )}
      <div className="grid min-w-0 items-start gap-3 @3xl/graph:grid-cols-[minmax(0,1.65fr)_minmax(15rem,1fr)]">
        <div className={!selected ? "col-span-full min-w-0 space-y-2" : "min-w-0 space-y-2"}>
          {visible.nodes.length ? (
            <ProjectIntelligenceCanvas
              nodes={visible.nodes}
              edges={visible.edges}
              path={path}
              selected={selected?.id}
              onSelect={inspect}
            />
          ) : (
            <p
              role="status"
              className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground"
            >
              {message("knowledgeGraph.noResults")}
            </p>
          )}
          {visible.nodes.length > 0 && (
            <NativeSelect
              size="sm"
              aria-label={gt`Choose a symbol`}
              value={selected?.id ?? ""}
              onChange={(event) => inspect(event.target.value)}
            >
              <option value="">{gt`Choose a symbol`}</option>
              {visible.nodes.map((node) => (
                <option key={node.id} value={node.id}>
                  {node.label}
                  {node.path ? " · " + sourceLabel(node) : ""}
                </option>
              ))}
            </NativeSelect>
          )}
          {location.view === "trace" && (
            <p className="text-xs text-muted-foreground">
              {message("projectIndexing.staticRelationshipsHint")}
            </p>
          )}
          {location.target && !path.size && (
            <p role="status" className="text-xs text-muted-foreground">
              {message("knowledgeGraph.noRelationships")}
            </p>
          )}
          {graph.truncated && (
            <p className="text-xs text-muted-foreground">{message("knowledgeGraph.truncated")}</p>
          )}
        </div>
        {selected && (
          <aside className="min-w-0 space-y-3 rounded-xl border p-3 text-xs @3xl/graph:max-h-[52dvh] @3xl/graph:overflow-auto">
            <div className="space-y-1">
              <p className="text-muted-foreground">
                {[selected.feature, selected.language, selected.kind].filter(Boolean).join(" · ")}
              </p>
              <h3 className="text-sm font-semibold wrap-anywhere">{selected.label}</h3>
              {selected.path && (
                <p className="font-mono text-2xs break-all">{sourceLabel(selected)}</p>
              )}
              <p className="text-muted-foreground">{evidence(selected)}</p>
            </div>
            {selected.summary && (
              <p className="whitespace-pre-wrap wrap-anywhere">{selected.summary}</p>
            )}
            {selected.reason && (
              <p className="text-muted-foreground wrap-anywhere">{selected.reason}</p>
            )}
            <div className="flex flex-wrap gap-1.5">
              {onAddContext && (
                <>
                  <Button
                    size="xs"
                    onClick={() =>
                      onAddContext([gt`What does this code do?`, reference].join("\n"))
                    }
                  >{gt`Ask agent`}</Button>
                  <Button
                    size="xs"
                    variant="outline"
                    onClick={() => onAddContext(reference)}
                  >{gt`Add to context`}</Button>
                </>
              )}
              {selected.path && (
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() => onOpenSource(selected.path!, selected.line ?? null)}
                >
                  {message("knowledgeGraph.openSource")}
                </Button>
              )}
              {visible.children.has(selected.id) && (
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() => {
                    const next = new Set(collapsed);
                    if (!next.delete(selected.id)) next.add(selected.id);
                    setCollapsed(next);
                  }}
                >
                  {message(
                    collapsed.has(selected.id)
                      ? "knowledgeGraph.expandNode"
                      : "knowledgeGraph.collapseNode",
                  )}
                </Button>
              )}
              <Button
                size="xs"
                variant="outline"
                onClick={() => explore(selected, "overview", true)}
              >{gt`Find references`}</Button>
              {graph.mode !== "lightweight" && (
                <>
                  <Button
                    size="xs"
                    variant="outline"
                    onClick={() => explore(selected, "impact")}
                  >{gt`Show impact`}</Button>
                  <Button
                    size="xs"
                    variant="outline"
                    onClick={() => explore(selected, "trace")}
                  >{gt`Trace execution`}</Button>

                  <Button
                    size="xs"
                    variant="outline"
                    onClick={() => explore(selected, "tests")}
                  >{gt`Show tests`}</Button>
                </>
              )}
            </div>
            {graph.mode !== "lightweight" && selected.id.length <= 512 && (
              <NativeSelect
                size="xs"
                aria-label={gt`Trace to`}
                value={location.target ?? ""}
                onChange={(event) =>
                  explore(selected, "trace", false, event.target.value || undefined)
                }
              >
                <option value="">{gt`Trace to`}</option>
                {graph.nodes
                  .filter((node) => node.id !== selected.id && node.id.length <= 512)
                  .map((node) => (
                    <option key={node.id} value={node.id}>
                      {node.label}
                    </option>
                  ))}
              </NativeSelect>
            )}
            <div className="space-y-2 border-t pt-2">
              <h4 className="font-medium">{message("knowledgeGraph.relationships")}</h4>
              {!related.length && (
                <p className="text-muted-foreground">{message("knowledgeGraph.noRelationships")}</p>
              )}
              {related.map((edge) => {
                const outgoing = edge.source === selected.id;
                const other = byId.get(outgoing ? edge.target : edge.source);
                return (
                  <div
                    key={JSON.stringify([
                      edge.source,
                      edge.kind,
                      edge.target,
                      edge.path,
                      edge.line,
                    ])}
                    className="space-y-1"
                  >
                    <div className="flex items-center gap-1 overflow-hidden">
                      {outgoing ? (
                        <ArrowRightIcon className="size-3 shrink-0" />
                      ) : (
                        <ArrowLeftIcon className="size-3 shrink-0" />
                      )}
                      <code className="text-muted-foreground">{edge.kind}</code>
                      {other ? (
                        <Button
                          size="micro"
                          variant="ghost"
                          className="min-w-0 shrink"
                          onClick={() => inspect(other.id)}
                        >
                          <span className="truncate">{other.label}</span>
                        </Button>
                      ) : null}
                    </div>
                    <p className="text-muted-foreground">{evidence(edge)}</p>
                    {edge.excerpt && (
                      <pre className="max-h-24 overflow-auto rounded-md bg-muted/50 p-2 font-mono text-2xs whitespace-pre-wrap wrap-anywhere select-text">
                        {edge.excerpt}
                      </pre>
                    )}
                    <Button
                      size="micro"
                      variant="ghost-muted"
                      className="max-w-full"
                      onClick={() => onOpenSource(edge.path, edge.line)}
                    >
                      <span className="truncate">{sourceLabel(edge)}</span>
                      <ChevronRightIcon />
                    </Button>
                  </div>
                );
              })}
            </div>
          </aside>
        )}
      </div>
      {graph.gaps.length > 0 && (
        <details className="text-xs text-muted-foreground">
          <summary className="cursor-pointer">
            {message("projectIndexing.gaps", { count: number(graph.gaps.length) })}
          </summary>
          <ul className="mt-2 max-h-36 list-disc space-y-1 overflow-auto ps-4">
            {graph.gaps.map((gap) => (
              <li className="wrap-anywhere" key={gap}>
                {gap}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

export function ProjectIntelligencePanel(props: ProjectIntelligencePanelProps) {
  const { message } = useInterfaceTranslator();
  const gt = useGT();
  const [history, setHistory] = useState({
    past: [] as GraphLocation[],
    current: initialLocation,
    future: [] as GraphLocation[],
  });
  const location = history.current;
  const [refresh, setRefresh] = useState(0);
  const full = resolveProjectIndexSettings(props.status.settings, props.status.defaults).enabled;
  const request = graphRequest(location, props.currentTask, !full);
  const result = useProjectIndexQuery({
    api: props.api,
    scope: props.scope,
    environmentId: props.environmentId,
    request,
    revision: props.status.revision,
    workspaceFingerprint: props.status.scope.workspaceFingerprint,
    refreshToken: JSON.stringify([props.invalidationEpoch, refresh, props.status.settings]),
  });
  const graph = result?.result?.intelligence;
  const cursor = result?.result?.nextCursor;
  const go = (next: GraphLocation) =>
    setHistory({ past: [...history.past.slice(-31), location], current: next, future: [] });
  const previous = history.past.at(-1),
    next = history.future.at(-1);
  const labels = {
    architecture: gt`Architecture`,
    feature: gt`Features`,
    overview: gt`Dependencies`,
    trace: gt`Execution flow`,
    impact: gt`Impact`,
    tests: gt`Tests`,
    history: gt`Git history`,
    changes: gt`Current changes`,
    task: gt`Current task`,
  };
  const tab = location.view;
  const [input, setInput] = useState("");
  const [ref, setRef] = useState("");
  const navigate = (to: GraphLocation) => {
    go(to);
    setInput(to.query);
    setRef(to.ref);
  };
  return (
    <div className="min-w-0 space-y-3">
      <div className="flex flex-wrap items-center gap-1">
        <Button
          variant="ghost-muted"
          size="icon-xs"
          disabled={!previous}
          aria-label={gt`Back`}
          onClick={() => {
            if (previous) {
              setInput(previous.query);
              setRef(previous.ref);
              setHistory({
                past: history.past.slice(0, -1),
                current: previous,
                future: [...history.future, location],
              });
            }
          }}
        >
          <ArrowLeftIcon />
        </Button>
        <Button
          variant="ghost-muted"
          size="icon-xs"
          disabled={!next}
          aria-label={gt`Forward`}
          onClick={() => {
            if (next) {
              setInput(next.query);
              setRef(next.ref);
              setHistory({
                past: [...history.past, location],
                current: next,
                future: history.future.slice(0, -1),
              });
            }
          }}
        >
          <ArrowRightIcon />
        </Button>
        {full ? (
          <NativeSelect
            size="sm"
            className="flex-1"
            aria-label={gt`Graph view`}
            value={tab}
            onChange={(event) => {
              const view = modes.find((value) => value === event.target.value);
              if (view)
                navigate({
                  ...initialLocation,
                  view,
                  ref: location.ref,
                  ...((view === "impact" || view === "trace") &&
                  (location.selected?.length ?? 0) <= 512
                    ? { focus: location.selected, selected: location.selected }
                    : {}),
                });
            }}
          >
            {modes.map((view) => (
              <option key={view} value={view}>
                {labels[view]}
              </option>
            ))}
          </NativeSelect>
        ) : (
          <span className="flex-1 text-xs">{gt`Lightweight graph`}</span>
        )}
        <Button
          variant="ghost-muted"
          size="icon-xs"
          aria-label={gt`Refresh`}
          onClick={() => {
            setRefresh(refresh + 1);
            props.onRefresh();
          }}
        >
          <RotateCwIcon />
        </Button>
        {props.onReindex && (
          <Button variant="outline" size="xs" onClick={props.onReindex}>{gt`Reindex`}</Button>
        )}
      </div>
      <form
        className="flex min-w-0 items-center gap-1"
        onSubmit={(event) => {
          event.preventDefault();
          navigate({ view: tab, query: input.trim(), ref: ref.trim() });
        }}
      >
        <Input
          size="sm"
          type="search"
          maxLength={8000}
          placeholder={message("knowledgeGraph.search.placeholder")}
          aria-label={message("knowledgeGraph.search.label")}
          value={input}
          onChange={(event) => setInput(event.target.value)}
        />
        {tab === "changes" && (
          <Input
            font="mono"
            size="sm"
            maxLength={512}
            pattern={String.raw`(?!-)[^\s\x00-\x1f]+`}
            placeholder="HEAD"
            aria-label={gt`Git reference`}
            value={ref}
            onChange={(event) => setRef(event.target.value)}
          />
        )}
        <Button
          size="icon-sm"
          type="submit"
          variant="outline"
          aria-label={message("knowledgeGraph.search.label")}
        >
          <SearchIcon />
        </Button>
      </form>
      {tab === "impact" && !location.focus && (
        <p className="text-xs text-muted-foreground">{gt`Choose a symbol`}</p>
      )}
      {tab === "task" && !location.query && (
        <p className="line-clamp-2 text-xs text-muted-foreground">
          {props.currentTask || message("knowledgeGraph.search.placeholder")}
        </p>
      )}
      {result?.error || result?.scopeChanged ? (
        <p className="text-xs text-destructive-foreground" role="alert">
          {result?.error ?? message("projectIndexing.scopeChanged")}
        </p>
      ) : !result ? (
        <p className="text-xs text-muted-foreground" role="status">
          {message("knowledgeGraph.loading")}
        </p>
      ) : graph ? (
        <GraphData
          key={result.resourceKey}
          graph={graph}
          location={location}
          go={navigate}
          onOpenSource={props.onOpenSource}
          onAddContext={props.onAddContext}
        />
      ) : (
        <p className="text-xs text-muted-foreground" role="status">
          {message("knowledgeGraph.noResults")}
        </p>
      )}
      {cursor && (
        <Button
          size="xs"
          variant="outline"
          onClick={() => go({ ...location, cursor, selected: undefined })}
        >
          {message("projectIndexing.nextPage")}
        </Button>
      )}
    </div>
  );
}
