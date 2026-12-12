import type { ProjectIndexClientApi } from "@t3tools/client-runtime/project-indexing";
import {
  DEFAULT_PROJECT_INDEX_SETTINGS,
  EMPTY_PROJECT_INDEX_COVERAGE,
  EnvironmentId,
  ProjectId,
  ThreadId,
  type ProjectIndexQueryInput,
  type ProjectIndexQueryResultV1,
  type ProjectIntelligenceGraph,
  type ProjectIndexStatusV1,
} from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { act, render } from "../../../test/render";
import "~/index.css";
import { ProjectIntelligencePanel } from "./ProjectIntelligencePanel";

const scope = { projectId: ProjectId.make("project"), threadId: ThreadId.make("chat") };
const common = { confidence: 1, provenance: "compiler" as const, freshness: "current" as const };
const sample: ProjectIntelligenceGraph = {
  mode: "full",
  revision: 4,
  gaps: [],
  truncated: false,
  nodes: [
    {
      ...common,
      id: "app",
      kind: "file",
      label: "App",
      path: "src/App.tsx",
      line: 11,
      language: "TSX",
    },
    {
      ...common,
      id: "picker",
      kind: "symbol",
      label: "BranchPicker",
      path: "src/Picker.tsx",
      line: 12,
      language: "TSX",
    },
    {
      ...common,
      id: "style",
      kind: "file",
      label: "Styles",
      path: "src/Deck.css",
      line: 9,
      language: "CSS",
    },
  ],
  edges: [
    {
      ...common,
      kind: "renders",
      source: "app",
      target: "picker",
      path: "src/App.tsx",
      line: 19,
      excerpt: "<BranchPicker />",
    },
    {
      ...common,
      kind: "styled-by",
      source: "picker",
      target: "style",
      path: "src/Deck.css",
      line: 9,
      provenance: "inferred",
      confidence: 0.65,
    },
  ],
};

function fixture(enabled: boolean) {
  const status: ProjectIndexStatusV1 = {
    version: 1,
    scope: { ...scope, scopeId: "repo", workspaceFingerprint: "checkout-a" },
    settings: { ...DEFAULT_PROJECT_INDEX_SETTINGS, enabled },
    state: enabled ? "ready" : "disabled",
    revision: 4,
    coverage: EMPTY_PROJECT_INDEX_COVERAGE,
    updatedAt: "2026-09-20T12:00:00Z",
    gaps: [],
    job: null,
  };
  const requests: ProjectIndexQueryInput[] = [];
  const api: ProjectIndexClientApi = {
    getSettings: vi.fn<ProjectIndexClientApi["getSettings"]>(),
    getStatus: vi.fn<ProjectIndexClientApi["getStatus"]>(),
    updateSettings: vi.fn<ProjectIndexClientApi["updateSettings"]>(),
    start: vi.fn<ProjectIndexClientApi["start"]>(),
    control: vi.fn<ProjectIndexClientApi["control"]>(),
    checkModel: vi.fn<ProjectIndexClientApi["checkModel"]>(),
    subscribe: vi.fn(() => () => undefined),
    query: async (input): Promise<ProjectIndexQueryResultV1> => {
      requests.push(input);
      return {
        version: 1,
        scope: status.scope,
        revision: 4,
        operation: input.operation,
        intelligence: { ...sample, mode: enabled ? "full" : "lightweight" },
        summary: "",
        entities: [],
        callsites: [],
        modules: [],
        behaviors: [],
        flows: [],
        rules: [],
        evidence: [],
        gaps: [],
        coverage: status.coverage,
        nextCursor: null,
        truncated: false,
        estimatedTokens: 200,
      };
    },
  };
  return {
    requests,
    props: {
      api,
      environmentId: EnvironmentId.make("remote"),
      scope,
      status,
      invalidationEpoch: 0,
      currentTask: "Fix branch selector",
      onRefresh: vi.fn(),
      onOpenSource: vi.fn(),
      onAddContext: vi.fn(),
      onReindex: vi.fn(),
    },
  };
}

it("traces code in a worktree and passes the selected source to that chat", async () => {
  const { props, requests } = fixture(true);
  await using screen = await render(<ProjectIntelligencePanel {...props} />);
  const button = (name: string) => screen.getByRole("button", { name, exact: true });
  await button("App").click();
  expect(requests[0]).toMatchObject({ ...scope, operation: "architecture", includeGraph: true });
  await button("Pin").click();
  await expect.element(button("Unpin")).toBeVisible();
  await button("Open source").click();
  expect(props.onOpenSource).toHaveBeenCalledWith("src/App.tsx", 11);
  await button("Add to context").click();
  expect(props.onAddContext).toHaveBeenCalledWith(expect.stringContaining("src/App.tsx:11"));
  const select = async (label: string, value: string) => {
    const control = screen.getByRole("combobox", { name: label }).element() as HTMLSelectElement;
    await act(() => {
      control.value = value;
      control.dispatchEvent(new Event("change", { bubbles: true }));
    });
  };
  await select("Trace to", "style");
  await vi.waitFor(() =>
    expect(requests.at(-1)).toMatchObject({
      ...scope,
      operation: "trace",
      entityId: "app",
      targetEntityId: "style",
    }),
  );
  await vi.waitFor(() =>
    expect(screen.container.querySelectorAll("line.stroke-primary")).toHaveLength(2),
  );
  await button("Show impact").click();
  await vi.waitFor(() =>
    expect(requests.at(-1)).toMatchObject({ operation: "impact", entityId: "app" }),
  );
  await button("Back").click();
  await vi.waitFor(() => expect(requests.at(-1)).toMatchObject({ operation: "trace" }));
  await select("Graph view", "task");
  await vi.waitFor(() =>
    expect(requests.at(-1)).toMatchObject({ operation: "task", text: props.currentTask }),
  );
  await select("Graph view", "changes");
  const ref = screen.getByRole("textbox", { name: "Git reference" });
  await ref.fill("origin/main");
  await button("Search the Knowledge Graph").click();
  await vi.waitFor(() =>
    expect(requests.at(-1)).toMatchObject({ operation: "changes", gitRef: "origin/main" }),
  );
});

it("keeps local graph navigation available without full indexing and discards results for another checkout", async () => {
  const { props, requests } = fixture(false);
  const graph = (workspaceFingerprint: string) => (
    <ProjectIntelligencePanel
      {...props}
      status={{ ...props.status, scope: { ...props.status.scope, workspaceFingerprint } }}
      onAddContext={undefined}
      onReindex={undefined}
    />
  );
  await using screen = await render(graph("checkout-a"));
  await screen.getByRole("button", { name: "App", exact: true }).click();
  expect(requests[0]).toMatchObject({ ...scope, operation: "overview", includeGraph: true });
  await expect.element(screen.getByText("Lightweight graph")).toBeVisible();
  expect(screen.getByRole("button", { name: "Ask agent" }).query()).toBeNull();
  expect(screen.getByRole("button", { name: "Reindex" }).query()).toBeNull();
  await screen.rerender(graph("checkout-b"));
  await expect.element(screen.getByRole("alert")).toBeVisible();
  expect(screen.container.querySelector("[data-graph-key]")).toBeNull();
});
