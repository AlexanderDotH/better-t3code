import {
  isManagedDriverAllowed,
  type ProjectContextInput,
  type ProjectIndexQueryResultV1,
  type ProjectIndexSettings,
  type ProjectIndexSettingsPatch,
  type ProjectIndexStatusV1,
  type OrchestrationV2ThreadProjection,
  type ProjectIndexScopeV1,
  type ProjectIntelligenceGraph,
  type ProjectIntelligenceNode,
  type ServerConfig,
} from "@t3tools/contracts";
import { supportsModelSelectionPurpose } from "@t3tools/shared/model";
import { msg, type M } from "gt-i18n";

export const mobileGraphPerspectives = {
  architecture: msg("Architecture"),
  feature: msg("Features"),
  dependencies: msg("Dependencies"),
  trace: msg("Execution flow"),
  impact: msg("Impact"),
  tests: msg("Tests"),
  history: msg("Git history"),
  changes: msg("Current changes"),
  task: msg("Current task"),
} as const;
export type MobileGraphPerspective = keyof typeof mobileGraphPerspectives;
export const mobileGraphFilters = {
  language: msg("Language"),
  relationship: msg("Relationship"),
  confidence: msg("Confidence"),
  freshness: msg("Freshness"),
} as const;
export type MobileGraphFilter = keyof typeof mobileGraphFilters;
export const mobileIntelligenceToggles = {
  lightweightEnabled: msg("Lightweight graph"),
  autoRefresh: msg("Automatic refresh"),
  enhanced: msg("Enhanced indexing"),
  autoContext: msg("Automatic context"),
  includeHistory: msg("Include Git history"),
  includeTests: msg("Include tests"),
  includeConventions: msg("Include conventions"),
  compactionReferences: msg("Preserve references during compaction"),
} as const;
export const mobileIntelligenceFields = {
  maxWorkers: msg("Workers"),
  excludedPaths: msg("Excluded paths"),
  excludedFileTypes: msg("Excluded file types"),
  monthlyTokens: msg("Monthly tokens"),
  monthlyUsd: msg("Monthly budget (USD)"),
  contextTokens: msg("Context tokens"),
} as const;
export const mobileIntelligenceModels = {
  summaryModel: msg("Summary model"),
  embeddingModel: msg("Embedding model"),
  rerankingModel: msg("Reranking model"),
} as const;
export function mobileSettingValue(
  settings: ProjectIndexSettings,
  field: keyof typeof mobileIntelligenceFields,
) {
  const value = settings[field];
  return Array.isArray(value)
    ? value.join(", ")
    : String(
        value ??
          (field === "contextTokens"
            ? 2000
            : field === "maxWorkers"
              ? 2
              : field.startsWith("excluded")
                ? ""
                : 0),
      );
}

export function mobileSettingPatch(
  field: keyof typeof mobileIntelligenceFields,
  text: string,
): ProjectIndexSettingsPatch | null {
  if (field === "excludedPaths" || field === "excludedFileTypes") {
    const values = [
      ...new Set(
        text
          .split(/[,\n]/)
          .map((value) => value.trim())
          .filter(Boolean),
      ),
    ];
    return values.length <= 128 && values.every((value) => value.length <= 1024)
      ? { [field]: values }
      : null;
  }
  const value = Number(text.trim());
  if (!text.trim() || !Number.isFinite(value) || value < 0) return null;
  if (field !== "monthlyUsd" && !Number.isSafeInteger(value)) return null;
  if (field === "contextTokens" && (value < 1 || value > 24000)) return null;
  if (field === "maxWorkers" && (value < 1 || value > 16)) return null;
  return { [field]: value };
}

export function mobileIntelligenceModelOptions(
  config: ServerConfig,
  role: keyof typeof mobileIntelligenceModels,
  m: M,
) {
  const modelList = config.providers.flatMap((provider) => {
    if (
      !provider.enabled ||
      provider.status !== "ready" ||
      !isManagedDriverAllowed(config.managedPolicy, provider.driver)
    )
      return [];
    return provider.models.flatMap((model) => {
      const supported =
        role === "embeddingModel"
          ? (provider.driver === "lmstudio" || provider.driver === "openaiCompatible") &&
            model.isVerified !== false &&
            /embed|bge-|e5-|nomic-embed/i.test(model.slug)
          : provider.fetchWorkers?.commandExecutionPolicy === "deny" &&
            provider.fetchWorkers.maxRecommendedWorkers > 0 &&
            model.supportsTextGeneration !== false &&
            supportsModelSelectionPurpose(model, "text-generation") &&
            !!model.capabilities?.contextWindow;
      return supported
        ? [
            {
              label: (provider.displayName ?? provider.instanceId) + " · " + model.name,
              value: { instanceId: provider.instanceId, model: model.slug },
            },
          ]
        : [];
    });
  });
  return [
    {
      label:
        role === "embeddingModel"
          ? m(msg("Local"))
          : role === "rerankingModel"
            ? m(msg("Off"))
            : m(msg("Automatic")),
      value: null,
    },
    ...modelList,
  ];
}

export interface MobileGraphRequest {
  readonly perspective: MobileGraphPerspective;
  readonly text?: string;
  readonly gitRef?: string;
  readonly entityId?: string;
  readonly targetEntityId?: string;
  readonly references?: boolean;
}

export function mobileIntelligenceQuery(
  request: MobileGraphRequest,
  cursor?: string,
): ProjectContextInput {
  const text = request.text?.trim().slice(0, 8000);
  const selected = request.entityId;
  const mode = request.perspective;
  const operation =
    request.references && selected
      ? "callers"
      : mode === "dependencies"
        ? selected
          ? "trace"
          : text
            ? "search"
            : "overview"
        : mode === "impact" && !selected
          ? text
            ? "search"
            : "overview"
          : mode === "task" && !text
            ? "overview"
            : mode;
  return {
    operation,
    includeGraph: true,
    limit: 60,
    maxTokens: 6000,
    includeStale: true,
    ...(text ? { text } : {}),
    ...(selected ? { entityId: selected } : {}),
    ...(request.targetEntityId ? { targetEntityId: request.targetEntityId } : {}),
    ...(mode === "changes" && request.gitRef?.trim() ? { gitRef: request.gitRef.trim() } : {}),
    ...(cursor ? { cursor } : {}),
  };
}

type Filters = Partial<Record<MobileGraphFilter, string>>;
export function mobileGraphFilterOptions(graph: ProjectIntelligenceGraph, name: MobileGraphFilter) {
  switch (name) {
    case "language":
      return [
        ...new Set(graph.nodes.flatMap((node) => (node.language ? [node.language] : []))),
      ].sort();
    case "relationship":
      return [...new Set(graph.edges.map((edge) => edge.kind))].sort();
    case "confidence":
      return ["50%", "75%", "90%", "100%"];
    case "freshness":
      return [...new Set(graph.nodes.map((node) => node.freshness))];
  }
}

export function filterMobileGraph(
  graph: ProjectIntelligenceGraph,
  filters: Filters,
  isolateId: string | null,
  pinnedIds: ReadonlySet<string>,
) {
  const confidence = (Number.parseInt(filters.confidence ?? "0", 10) || 0) / 100;
  const edges = graph.edges.filter(
    (edge) =>
      (!filters.relationship || filters.relationship === edge.kind) &&
      (!filters.freshness || filters.freshness === edge.freshness) &&
      edge.confidence >= confidence &&
      (!isolateId || edge.source === isolateId || edge.target === isolateId),
  );
  const neighbors = new Set(edges.flatMap((edge) => [edge.source, edge.target]));
  const nodes = graph.nodes
    .filter(
      (node) =>
        (!filters.language || node.language === filters.language) &&
        (!filters.freshness || node.freshness === filters.freshness) &&
        node.confidence >= confidence &&
        ((!filters.relationship && !isolateId) || neighbors.has(node.id) || node.id === isolateId),
    )
    .sort((a, b) => Number(pinnedIds.has(b.id)) - Number(pinnedIds.has(a.id)));
  const ids = new Set(nodes.map((node) => node.id));
  return { nodes, edges: edges.filter((edge) => ids.has(edge.source) && ids.has(edge.target)) };
}

export function mobileGraphCitation(node: ProjectIntelligenceNode) {
  return [node.label, node.path ? node.path + (node.line ? ":" + node.line : "") : undefined]
    .filter(Boolean)
    .join(" · ");
}

export function mobileGraphDiagnostics(
  result: ProjectIndexQueryResultV1,
  status: ProjectIndexStatusV1,
  m: M,
  details?: ProjectIntelligenceGraph["diagnostics"],
) {
  const graph = result.intelligence;
  const info = details ?? graph?.diagnostics;
  const c = status.coverage;
  return [
    m(msg("Revision")) + " · " + result.revision,
    m(msg("Files")) + " · " + c.indexedFiles + " / " + c.eligibleFiles,
    m(msg("Symbols")) + " · " + c.totalEntities,
    m(msg("Relationships")) + " · " + (info?.edgeCount ?? graph?.edges.length ?? 0),
    m(msg("Unresolved references")) + " · " + c.unresolvedCallsites,
    m(msg("Language")) +
      " · " +
      [...new Set(graph?.nodes.flatMap((node) => (node.language ? [node.language] : [])))].join(
        ", ",
      ),
    m(msg("Stale")) +
      " · " +
      (graph?.nodes.filter((node) => node.freshness === "stale").length ?? 0),
    ...(info
      ? [
          m(msg("Storage")) + " · " + info.storageBytes + " B",
          m(msg("Queue")) + " · " + info.queued,
          m(msg("Usage")) + " · " + info.usedTokens + " · $" + info.usedUsd.toFixed(4),
          ...(info.pausedReason ? [info.pausedReason] : []),
          ...info.history.map(
            (row) => row.month + " · " + row.tokens + " · $" + row.usd.toFixed(4),
          ),
        ]
      : []),
    ...(graph?.gaps ?? []).slice(0, 6),
  ];
}

const initial: MobileGraphRequest = { perspective: "architecture" };
interface ViewState {
  readonly cursor?: string | undefined;
  readonly request: MobileGraphRequest;
  readonly selectedId: string | null;
}
interface BrowserState extends ViewState {
  readonly result: ProjectIndexQueryResultV1 | null;
  readonly diagnostics: ProjectIntelligenceGraph["diagnostics"];
  readonly loading: boolean;
  readonly error: string | null;
  readonly canGoBack: boolean;
  readonly canGoForward: boolean;
}

// History stores selectors only. Going back must query the live revision rather than replay old source.
export function createMobileGraphBrowser(
  scope: ProjectIndexScopeV1,
  query: (input: ProjectContextInput) => Promise<ProjectIndexQueryResultV1>,
) {
  const listeners = new Set<() => void>();
  const history: ViewState[] = [{ request: initial, selectedId: null }];
  let index = 0;
  let generation = 0;
  let published = "";
  let state: BrowserState = {
    ...history[0]!,
    loading: false,
    error: null,
    result: null,
    diagnostics: undefined,
    canGoBack: false,
    canGoForward: false,
  };
  const publish = (patch: Partial<BrowserState>) => {
    state = { ...state, ...patch, canGoBack: index > 0, canGoForward: index < history.length - 1 };
    for (const listener of listeners) listener();
  };
  const load = async () => {
    const current = ++generation;
    const view = history[index]!;
    publish({ ...view, loading: true, result: null, error: null, diagnostics: undefined });
    try {
      const result = await query(mobileIntelligenceQuery(view.request, view.cursor));
      if (current !== generation) return;
      if (
        result.scope.scopeId !== scope.scopeId ||
        result.scope.workspaceFingerprint !== scope.workspaceFingerprint ||
        result.scope.projectId !== scope.projectId ||
        result.scope.threadId !== scope.threadId
      ) {
        publish({ loading: false });
        return;
      }
      publish({ result, loading: false, diagnostics: result.intelligence?.diagnostics });
    } catch (error) {
      if (current === generation)
        publish({ error: error instanceof Error ? error.message : String(error), loading: false });
    }
  };
  const navigate = (view: ViewState) => {
    history.splice(index + 1);
    history.push(view);
    if (history.length > 32) history.shift();
    index = history.length - 1;
  };
  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
        if (!listeners.size) {
          generation++;
          published = "";
        }
      };
    },
    getSnapshot: () => state,
    async inspect() {
      if (!state.result || state.result.intelligence?.mode === "lightweight") return;
      const current = generation;
      try {
        const result = await query({
          operation: "overview",
          includeGraph: true,
          limit: 8,
          maxTokens: 6000,
        });
        if (
          generation !== current ||
          result.revision !== state.result?.revision ||
          result.scope.scopeId !== scope.scopeId ||
          result.scope.workspaceFingerprint !== scope.workspaceFingerprint ||
          result.scope.threadId !== scope.threadId ||
          result.scope.projectId !== scope.projectId
        )
          return;
        publish({ diagnostics: result.intelligence?.diagnostics });
      } catch (error) {
        if (current === generation)
          publish({ error: error instanceof Error ? error.message : String(error) });
      }
    },
    sync: (revision: number, settings: ProjectIndexSettings) => {
      const key = JSON.stringify([revision, settings]);
      if (key === published) return;
      published = key;
      history[index] = { request: state.request, selectedId: state.selectedId };
      return load();
    },
    refresh: () => {
      history[index] = { request: state.request, selectedId: state.selectedId };
      return load();
    },
    browse(request: MobileGraphRequest) {
      navigate({ request, selectedId: request.entityId ?? null });
      return load();
    },
    select(selectedId: string | null) {
      if (state.selectedId === selectedId) return;
      const view = { ...history[index]!, selectedId };
      navigate(view);
      publish(view);
    },
    go(delta: -1 | 1) {
      if (index + delta < 0 || index + delta >= history.length) return;
      index += delta;
      return load();
    },
    more() {
      const cursor = state.result?.nextCursor;
      if (!cursor) return;
      navigate({ request: state.request, selectedId: null, cursor });
      return load();
    },
  };
}

export function mobileGraphActions(
  node: ProjectIntelligenceNode,
  m: M,
  graph: ProjectIntelligenceGraph | undefined,
  pinnedIds: ReadonlySet<string>,
) {
  const ids = node.id.length <= 512 ? { entityId: node.id } : { text: node.label };
  const references = {
    label: m(msg("Find references")),
    request: { perspective: "dependencies", references: true, ...ids },
  } as const;
  if (graph?.mode === "lightweight") return [references];
  const anchor = graph?.nodes.find(
    (item) => item.id !== node.id && item.id.length <= 512 && pinnedIds.has(item.id),
  );
  return [
    { label: m(msg("Show impact")), request: { perspective: "impact", ...ids } },
    { label: m(msg("Trace execution")), request: { perspective: "trace", ...ids } },
    ...(anchor && node.id.length <= 512
      ? [
          {
            label: m(msg("Trace execution")) + " · " + anchor.label + " → " + node.label,
            request: {
              perspective: "trace" as const,
              entityId: anchor.id,
              targetEntityId: node.id,
            },
          },
        ]
      : []),
    references,
    { label: m(msg("Show tests")), request: { perspective: "tests", ...ids } },
    { label: m(msg("Git history")), request: { perspective: "history", ...ids } },
  ] as const;
}

export function mobileGraphDraft(node: ProjectIntelligenceNode, ask: boolean, m: M) {
  const reference = mobileGraphCitation(node);
  return ask
    ? m(msg`Explain ${{ reference }} and show the relevant source files and tests.`)
    : reference;
}

export function mobileGraphTask(items: OrchestrationV2ThreadProjection["visibleTurnItems"]) {
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i]?.item;
    if (
      item?.type === "user_message" &&
      item.createdBy === "user" &&
      !item.text.trimStart().startsWith("/")
    )
      return item.text.trim().slice(0, 8000);
  }
  return "";
}
