// @effect-diagnostics nodeBuiltinImport:off -- Report isolated benchmark worker heap samples with the synthetic retrieval metrics.
import * as NodeProcess from "node:process";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import {
  type ProjectIndexQueryInput,
  type ProjectIntelligenceRelation,
  ProjectIndexQueryResultV1,
} from "@t3tools/contracts";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import { analyzeProjectRelationships } from "../extraction/ProjectRelationships.ts";
import { projectIntelligencePage } from "../integration/ProjectIntelligencePage.ts";
import { formatProjectIndexTurnContext } from "../integration/ProjectIndexTurnContext.ts";
import { openKnowledgeStore } from "../persistence/KnowledgeStore.ts";
import { queryProjectContext } from "../query/ProjectContextQuery.ts";
import { rankProjectIntelligence } from "../query/ProjectIntelligenceRanking.ts";
import {
  extractSyntheticIndexFixture,
  publishSyntheticIndexFixture,
  syntheticIndexScope,
} from "./SyntheticIndexFixture.ts";

const files = [
  {
    path: "tsconfig.json",
    content: JSON.stringify({
      compilerOptions: { jsx: "preserve", module: "esnext", moduleResolution: "bundler" },
      include: ["src"],
    }),
  },
  { path: "AGENTS.md", content: "Read nearby tests before changing behaviour.\n" },
  {
    path: "src/components/BranchToolbarBranchSelector.tsx",
    content: `export function BranchToolbarBranchSelector() {
  return <button data-composer-context-control onClick={switchBranch}>Branch</button>;
}
function switchBranch() { return rpc.switchRef(); }`,
  },
  {
    path: "src/components/WorkspaceCardDeck.css",
    content:
      ".workspace-card-deck__peek-content [data-composer-context-control] { pointer-events: auto; }",
  },
  {
    path: "src/components/ChatWorkspaceDeck.browser.test.tsx",
    content: `import { BranchToolbarBranchSelector } from "./BranchToolbarBranchSelector";
export function openBranchPicker() { return <BranchToolbarBranchSelector />; }`,
  },
  {
    path: "src/contextCompaction/ContextCompactionEngine.ts",
    content: `export function prepareContextSummary(history: string[]) {
    return { summary: "Luna", fingerprint: history.join("") };
}`,
  },
  {
    path: "src/orchestration/Orchestrator.ts",
    content: `import { prepareContextSummary } from "../contextCompaction/ContextCompactionEngine";
export function useCompactionHandoff(messages: string[]) {
  return prepareContextSummary(messages).fingerprint;
}`,
  },
  {
    path: "src/settings/Settings.tsx",
    content: "export const sidebarIconVisibility = { usage: true, apps: true };",
  },
  {
    path: "src/components/Sidebar.tsx",
    content: `import { sidebarIconVisibility } from "../settings/Settings";
export function Sidebar() { return sidebarIconVisibility.apps ? <button>Apps</button> : null; }`,
  },
  {
    path: "src/providers/ProviderStore.ts",
    content: "export function useProviderStore() { return {selectedModel: 'test', usage: 14}; }",
  },
  {
    path: "src/components/Usage.tsx",
    content: `import { useProviderStore } from "../providers/ProviderStore";
export function Usage() {
  const active = useProviderStore();
  return <span>{active.selectedModel} {active.usage}</span>;
}`,
  },
  {
    path: "src/chat/useStreamingTextMotion.ts",
    content:
      "export function useStreamingTextMotion(streaming: boolean) { return streaming ? 'animate' : 'idle'; }",
  },
  {
    path: "src/chat/ChatMarkdown.tsx",
    content: `import { useStreamingTextMotion } from "./useStreamingTextMotion";
export function ChatMarkdown() {
  const motion = useStreamingTextMotion(false);
  return <p className={motion}>History</p>;
}`,
  },
  {
    path: "src/chat/ChatMarkdown.browser.test.tsx",
    content: `import { ChatMarkdown } from "./ChatMarkdown";
export function renderHistory() {return <ChatMarkdown />;}`,
  },
  {
    path: "src/rpc/Contracts.ts",
    content: 'export const WS_METHODS = {projectSearch: "project.search"};',
  },
  {
    path: "src/rpc/Server.ts",
    content: `import { WS_METHODS } from "./Contracts";
export function registerProjectSearch() {
  requireScope("workspace:read");
  return WS_METHODS.projectSearch;
}`,
  },
  {
    path: "src/rpc/Client.ts",
    content: `import { WS_METHODS } from "./Contracts";
export function projectSearch() { return request(WS_METHODS.projectSearch); }`,
  },
  { path: "services/IOrderService.cs", content: "public interface IOrderService { int Total(); }" },
  {
    path: "services/OrderService.cs",
    content: "public class OrderService : IOrderService { public int Total() => 5; }",
  },
  { path: "services/Program.cs", content: "services.AddScoped<IOrderService, OrderService>();" },
  {
    path: "tests/OrderServiceTests.cs",
    content:
      "public class OrderServiceTests { public int TestTotal() => new OrderService().Total(); }",
  },
  {
    path: "pages/Travel.razor",
    content:
      '@page "/travel"\n@inject IOrderService Orders\n<button class="submit" @onclick="Save">Submit</button>',
  },
  {
    path: "pages/Travel.razor.cs",
    content: "public partial class Travel { public void Save() {} }",
  },
  { path: "pages/Travel.razor.css", content: ".submit { color: green; }" },
  { path: "src/components/Unused.tsx", content: 'export const unrelated = "unrelated";' },
];

const scenarios: ReadonlyArray<{
  task: string;
  expected: string;
  relation: ProjectIntelligenceRelation;
  evidencePath: string;
}> = [
  {
    task: "Opening a branch dropdown in the composer activates the Git card",
    expected: "BranchToolbarBranchSelector.tsx",
    relation: "styled-by",
    evidencePath: "WorkspaceCardDeck.css",
  },
  {
    task: "Luna context compaction ignores the summary fingerprint during handoff",
    expected: "ContextCompactionEngine.ts",
    relation: "calls",
    evidencePath: "Orchestrator.ts",
  },
  {
    task: "Change sidebar icon visibility in settings",
    expected: "Sidebar.tsx",
    relation: "imports",
    evidencePath: "Sidebar.tsx",
  },
  {
    task: "Update provider usage on model selection",
    expected: "Usage.tsx",
    relation: "reads-state",
    evidencePath: "Usage.tsx",
  },
  {
    task: "Streaming text animation replays for chat history",
    expected: "useStreamingTextMotion.ts",
    relation: "calls",
    evidencePath: "ChatMarkdown.tsx",
  },
  {
    task: "Which backend RPC checks permission for project search?",
    expected: "Server.ts",
    relation: "guarded-by",
    evidencePath: "Server.ts",
  },
  {
    task: "Where should I change the order service implementation in C#?",
    expected: "OrderService.cs",
    relation: "implements",
    evidencePath: "OrderService.cs",
  },
  {
    task: "Update the travel page in Blazor and its styling",
    expected: "Travel.razor",
    relation: "styled-by",
    evidencePath: "Travel.razor.css",
  },
];

const encoder = new TextEncoder();
const validResult = Schema.is(ProjectIndexQueryResultV1);
const encodeReport = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

it.live(
  "finds the implementation in the first three paths and returns grounded evidence for eight project tasks",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const workspaceRoot = yield* fs.makeTempDirectoryScoped({
        prefix: "t3-intelligence-retrieval-",
      });
      const batch = yield* Effect.promise(() => extractSyntheticIndexFixture(workspaceRoot, files));
      const store = yield* openKnowledgeStore({ workspaceRoot });
      const revision = yield* publishSyntheticIndexFixture(store, batch, "project-intelligence");
      const scope = syntheticIndexScope(store);
      const graph = yield* Effect.promise(() =>
        analyzeProjectRelationships({
          cwd: workspaceRoot,
          revision,
          files: (batch.files ?? [])
            .filter((file) => file.status === "indexed")
            .map((file) => ({ path: file.path, hash: file.contentHash, language: file.language })),
          entities: batch.entities ?? [],
          imports: batch.imports ?? [],
          callsites: batch.callsites ?? [],
          excludedPaths: [],
          includeHistory: false,
        }),
      );
      const cases = yield* Effect.forEach(scenarios, (scenario) =>
        Effect.gen(function* () {
          const input = { operation: "task", text: scenario.task, maxTokens: 6000 } as const;
          const request: ProjectIndexQueryInput = {
            ...input,
            projectId: scope.projectId,
            includeGraph: true,
          };
          const heapBefore = NodeProcess.memoryUsage().heapUsed;
          const [staticTime, baseline] = yield* Effect.timed(
            queryProjectContext({ scope, workspaceRoot, input, reader: store }),
          );
          const heapAfterStatic = NodeProcess.memoryUsage().heapUsed;
          const [graphTime, { result, ranked }] = yield* Effect.timed(
            Effect.gen(function* () {
              const ranked = rankProjectIntelligence(graph, request);
              const base = yield* queryProjectContext({
                scope,
                workspaceRoot,
                input: { ...input, maxTokens: Math.floor(input.maxTokens * 0.55) },
                reader: store,
              });
              return {
                result: yield* projectIntelligencePage(request, scope, ranked, base),
                ranked,
              };
            }),
          );
          const heapAfterGraph = NodeProcess.memoryUsage().heapUsed;
          expect(validResult(result)).toBe(true);
          const top = [
            ...new Set(
              result.intelligence?.nodes.flatMap((node) => (node.path ? [node.path] : [])),
            ),
          ].slice(0, 3);
          const baselineTop = [
            ...new Set(baseline.entities.map((entity) => entity.filePath)),
          ].slice(0, 3);
          const hit = (paths: readonly string[]) =>
            paths.some((path) => path.endsWith("/" + scenario.expected));
          let page = result;
          let grounded = false;
          let pages = 0;
          while (pages < 12) {
            pages++;
            grounded =
              page.intelligence?.edges.some(
                (edge) =>
                  edge.kind === scenario.relation &&
                  edge.path.endsWith("/" + scenario.evidencePath) &&
                  edge.line > 0 &&
                  edge.line <=
                    (files.find((item) => item.path === edge.path)?.content.split("\n").length ??
                      0) &&
                  edge.freshness === "current",
              ) ?? false;
            if (grounded || !page.nextCursor) break;
            const previous = page.nextCursor;
            page = yield* projectIntelligencePage({ ...request, cursor: previous }, scope, ranked);
            expect(page.nextCursor).not.toBe(previous);
            expect(page.estimatedTokens).toBeLessThanOrEqual(input.maxTokens);
          }
          const context = formatProjectIndexTurnContext(result) ?? "";
          expect(encoder.encode(context).byteLength).toBeLessThanOrEqual(2000);
          expect(result.estimatedTokens).toBeLessThanOrEqual(input.maxTokens);
          return {
            ...scenario,
            top,
            baselineTop,
            grounded,
            pages,
            staticHeapDelta: heapAfterStatic - heapBefore,
            graphHeapDelta: heapAfterGraph - heapAfterStatic,
            hit: hit(top),
            baselineHit: hit(baselineTop),
            contextBytes: encoder.encode(context).byteLength,
            graphTokens: result.estimatedTokens,
            staticTokens: baseline.estimatedTokens,
            graphQueryMs: Duration.toMillis(graphTime),
            staticQueryMs: Duration.toMillis(staticTime),
            modelCalls: 0,
          };
        }),
      );
      const report = {
        cases,
        baselineHits: cases.filter((c) => c.baselineHit).length,
        graphHits: cases.filter((c) => c.hit).length,
      };
      yield* Effect.logInfo("Project intelligence retrieval " + encodeReport(report));
      expect(cases.filter((c) => !c.hit || !c.grounded)).toEqual([]);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
