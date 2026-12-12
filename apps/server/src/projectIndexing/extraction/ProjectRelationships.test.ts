// @effect-diagnostics nodeBuiltinImport:off -- Isolated repositories exercise local Git history, extraction and file drift.
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { ProjectIntelligenceGraph } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { expect, it } from "vite-plus/test";

import { extractFile, scanInventory } from "./index.ts";
import { analyzeProjectRelationships, ProjectRelationshipMemo } from "./ProjectRelationships.ts";
import { sourceHash } from "./source.ts";

const isGraph = Schema.is(ProjectIntelligenceGraph);

async function project(files: Record<string, string>) {
  const cwd = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "relations-"));
  for (const [file, source] of Object.entries(files)) {
    const absolute = NodePath.join(cwd, file);
    await NodeFSP.mkdir(NodePath.dirname(absolute), { recursive: true });
    await NodeFSP.writeFile(absolute, source);
  }
  return {
    cwd,
    input: {
      cwd,
      revision: 1,
      files: Object.entries(files).map(([path, source]) => ({ path, hash: sourceHash(source) })),
      entities: [],
      imports: [],
      callsites: [],
      excludedPaths: [],
    },
    git: (...args: string[]) =>
      NodeChildProcess.execFileSync(
        "git",
        [
          "-c",
          "commit.gpgsign=false",
          "-c",
          "user.name=Test",
          "-c",
          "user.email=test@example.invalid",
          ...args,
        ],
        { cwd, encoding: "utf8" },
      ).trim(),
    async [Symbol.asyncDispose]() {
      await NodeFSP.rm(cwd, { recursive: true, force: true });
    },
  };
}

it("builds a verifiable graph across React, CSS, .NET and Razor with static and measured test evidence", async () => {
  await using fixture = await project({
    "src/Checkout.tsx": `import { Cart } from './Cart';
export function Checkout() {
 const [items,setItems] = useState([]);
 const create = useAtomCommand(orders.create);
 const canSubmit = useEnvironmentScope(environment, OrderWriteScope);
 return <Cart data-order-panel="" onSubmit={() => setItems([])} />;
}`,
    "src/Cart.tsx": "export function Cart() { return <section />; }",
    "src/Cart.test.tsx": "import {Cart} from './Cart';\nrender(<Cart />);",
    "src/actions.ts":
      "export const orders = { create: createEnvironmentRpcCommand(runtime, {tag: WS_METHODS.createOrder}) };",
    "src/permissions.ts": "const permissions = { [WS_METHODS.createOrder]: OrderWriteScope };",
    "src/server.ts": "export const handlers = { [WS_METHODS.createOrder]: () => orders.create() };",
    "src/style.css": "/* marker */\n[data-order-panel] {display: grid}",
    "AGENTS.md": "Use the repository reference docs.",
    "README.md": "See [Cart](./src/Cart.tsx).",
    "package.json": '{"name":"shop","dependencies":{"react":"19"}}',
    "reports/lcov.info": "SF:src/Cart.tsx\nDA:1,4\nDA:2,0\nend_of_record",
    "Services/IOrder.cs": "public interface IOrder {}",
    "Services/Order.cs": "public class Order : IOrder {}",
    "Services/Program.cs": "services.AddScoped<IOrder, Order>();",
    "Pages/OrderEntry.razor":
      '@page "/shop/orders"\n@inject IOrder Service\n<button @onclick="Save">Save</button>',
    "Pages/OrderEntry.razor.cs": "public partial class OrderEntry { public void Save() {} }",
    "Pages/OrderEntry.razor.css": "button { color: red }",
    "migrations/table.sql": "CREATE TABLE orders (id INT);",
  });
  const inventory = await scanInventory(fixture.cwd);
  const indexed = await Promise.all(
    inventory.files.map((file) => extractFile({ root: fixture.cwd, file })),
  );
  const graph = await analyzeProjectRelationships({
    ...fixture.input,
    files: indexed
      .filter((item) => item.file.status === "indexed")
      .map(({ file }) => ({ path: file.path, hash: file.contentHash })),
    entities: indexed.flatMap((item) => item.entities),
    imports: indexed.flatMap((item) => item.imports),
    callsites: indexed.flatMap((item) => item.callsites),
  });
  expect(isGraph(graph)).toBe(true);
  expect(graph.edges).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        kind: "invokes-rpc",
        target: "rpc:createOrder",
        path: "src/Checkout.tsx",
        line: 4,
      }),
      expect.objectContaining({
        kind: "uses",
        source: "rpc:createOrder",
        target: "file:src/server.ts",
        line: 1,
      }),
      expect.objectContaining({
        kind: "guarded-by",
        source: "rpc:createOrder",
        target: "permission:OrderWriteScope",
        path: "src/permissions.ts",
      }),
    ]),
  );
  for (const kind of [
    "declares",
    "contains",
    "uses",
    "imports",
    "depends-on",
    "reads-state",
    "writes-state",
    "invokes-rpc",
    "guarded-by",
    "handles-event",
    "persists-to",
    "configured-by",
    "documents",
  ])
    expect(
      graph.edges.some((edge) => edge.kind === kind),
      kind,
    ).toBe(true);
  const paths = new Map(graph.nodes.map((node) => [node.id, node.path]));
  const connects = (source: string, target: string, kind: string) =>
    graph.edges.find(
      (edge) =>
        paths.get(edge.source) === source &&
        paths.get(edge.target) === target &&
        edge.kind === kind,
    );
  expect(connects("src/Checkout.tsx", "src/Cart.tsx", "renders")?.line).toBe(6);
  expect(connects("src/Checkout.tsx", "src/style.css", "styled-by")?.line).toBe(2);
  expect(connects("Services/Order.cs", "Services/IOrder.cs", "implements")?.provenance).toBe(
    "inferred",
  );
  expect(connects("Services/Program.cs", "Services/IOrder.cs", "uses")).toBeDefined();
  expect(connects("Pages/OrderEntry.razor", "Pages/OrderEntry.razor.cs", "uses")).toBeDefined();
  expect(
    connects("Pages/OrderEntry.razor", "Pages/OrderEntry.razor.css", "styled-by"),
  ).toBeDefined();
  expect(connects("Pages/OrderEntry.razor", "Services/IOrder.cs", "uses")).toBeDefined();
  expect(connects("src/Cart.tsx", "src/Cart.test.tsx", "tested-by")?.provenance).toBe("inferred");
  expect(connects("src/Cart.tsx", "reports/lcov.info", "tested-by")).toMatchObject({
    provenance: "observed",
    excerpt: "1/2 lines covered",
    freshness: "unknown",
  });
});

it("keeps oversized-file declarations, rejects changed inputs and redacts bounded evidence", async () => {
  const file = "src/Large.ts";
  const source = "export const large = 1;\n" + " ".repeat(1_048_576);
  await using fixture = await project({
    [file]: source,
    "src/config.ts": 'const apiKey = "sensitive_value"; requireScope("service:read");',
  });
  const entity = {
    id: "large",
    filePath: file,
    kind: "variable" as const,
    name: "large",
    qualifiedName: "large",
    language: "typescript",
    range: { startLine: 1, startColumn: 1, endLine: 1, endColumn: 20 },
    sourceHash: sourceHash(source),
    provenance: "parser" as const,
    freshness: "current" as const,
    evidenceIds: [],
  };
  const input = { ...fixture.input, entities: [entity], memo: new ProjectRelationshipMemo() };
  const graph = await analyzeProjectRelationships(input);
  expect(graph.truncated).toBe(true);
  expect(graph.nodes.some((node) => node.id === "large")).toBe(true);
  expect(JSON.stringify(graph)).not.toContain("sensitive_value");
  expect(graph.edges.some((edge) => edge.kind === "guarded-by")).toBe(true);
  const matching = await analyzeProjectRelationships({ ...input, revision: 2 });
  expect(matching.edges).toEqual(graph.edges);
  await NodeFSP.writeFile(
    NodePath.join(fixture.cwd, "src/config.ts"),
    'requireScope("service:edit")',
  );
  await NodeFSP.appendFile(NodePath.join(fixture.cwd, file), "\n");
  const stale = await analyzeProjectRelationships(input);
  expect(stale.edges.some((edge) => edge.kind === "guarded-by")).toBe(false);
  const newRevision = await analyzeProjectRelationships({
    ...input,
    revision: 3,
    files: [{ path: "src/config.ts", hash: sourceHash('requireScope("service:edit")') }],
  });
  expect(newRevision.edges.some((edge) => edge.target === "permission:service:edit")).toBe(true);
  expect(newRevision.edges.some((edge) => edge.target === "permission:service:read")).toBe(false);
  expect(stale.nodes.some((node) => node.id === "large")).toBe(false);
  expect(stale.nodes.find((node) => node.path === file)).toMatchObject({ freshness: "stale" });
});

it("uses local Git evidence, filters configured exclusions and declines stale source bytes", async () => {
  await using fixture = await project({
    "A.ts": "export const a=1;\n",
    "B name.ts": "export const b=2;\n",
    "hidden/C.ts": "export const c=3;",
    "docs.md": "# Documentation",
  });
  fixture.git("init", "-q");
  fixture.git("add", ".");
  fixture.git("commit", "-qm", "first");
  const base = fixture.git("rev-parse", "HEAD");
  for (const file of ["A.ts", "B name.ts"])
    await NodeFSP.appendFile(NodePath.join(fixture.cwd, file), "// changed\n");
  fixture.git("commit", "-qam", "fix order handling");
  const input = {
    ...fixture.input,
    excludedPaths: ["hidden"],
    excludedFileTypes: [".md"],
    gitRef: base,
    files: fixture.input.files.map((file) => ({
      ...file,
      hash: sourceHash(
        file.path === "A.ts"
          ? "export const a=1;\n// changed\n"
          : "export const b=2;\n// changed\n",
      ),
    })),
  };
  const graph = await analyzeProjectRelationships(input);
  expect(graph.nodes.filter((node) => node.changed).map((node) => node.path)).toEqual([
    "A.ts",
    "B name.ts",
  ]);
  expect(graph.nodes.filter((node) => node.kind === "commit")).toHaveLength(2);
  expect(graph.edges.find((edge) => edge.kind === "co-changes-with")).toMatchObject({
    source: "file:A.ts",
    target: "file:B name.ts",
    provenance: "inferred",
  });
  expect(JSON.stringify(graph)).not.toMatch(/hidden|docs\.md/);
  const stale = await analyzeProjectRelationships({ ...fixture.input, includeHistory: false });
  expect(stale.nodes.find((node) => node.path === "A.ts")?.freshness).toBe("stale");
  expect(stale.nodes.some((node) => node.kind === "commit")).toBe(false);
  await expect(
    analyzeProjectRelationships({ ...input, signal: AbortSignal.abort() }),
  ).rejects.toThrow();
});
