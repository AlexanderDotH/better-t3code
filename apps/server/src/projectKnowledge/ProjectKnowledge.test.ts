import * as NodeServices from "@effect/platform-node/NodeServices";
import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import { expect } from "vite-plus/test";

import { ProjectId, ProjectMemoryStableKey, ThreadId } from "@t3tools/contracts";

import * as ServerConfig from "../config.ts";
import * as ProjectMemoryStore from "../projectMemory/ProjectMemoryStore.ts";
import * as VcsProcess from "../vcs/VcsProcess.ts";
import * as WorkspaceEntries from "../workspace/WorkspaceEntries.ts";
import * as WorkspacePaths from "../workspace/WorkspacePaths.ts";
import * as WorkspaceSearchIndex from "../workspace/WorkspaceSearchIndex.ts";
import * as ProjectKnowledge from "./ProjectKnowledge.ts";

const layer = Layer.empty.pipe(
  Layer.provideMerge(WorkspaceEntries.layer.pipe(Layer.provide(WorkspacePaths.layer))),
  Layer.provideMerge(WorkspaceSearchIndex.WorkspaceSearchIndexMap.layer),
  Layer.provideMerge(VcsProcess.layer),
  Layer.provide(
    ServerConfig.ServerConfig.layerTest(process.cwd(), { prefix: "t3-project-knowledge-" }),
  ),
  Layer.provideMerge(NodeServices.layer),
);

const files: Record<string, string> = {
  "package.json": '{ "name": "fixture-root" }',
  "AGENTS.md": "Root rules.",
  "src/auth/SessionStore.ts": "export class SessionStore {}\n// login sessions\n",
  "src/auth/PairingTokens.ts": "export const pairingToken = 1;\n",
  "src/auth/AGENTS.md": "Auth rules.",
  "src/ui/Button.tsx": "export function Button() {}\n",
  "src/ui/Button.test.tsx": "test('button')\n",
  "src/ui/Card.tsx": 'import { Button } from "./Button";\nexport function Card() {}\n',
  ".env": "TOKEN=secret\n",
};

const setup = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const workspaceRoot = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-pk-workspace-" });
  const t3Home = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-pk-home-" });
  for (const [relativePath, content] of Object.entries(files)) {
    const filePath = path.join(workspaceRoot, relativePath);
    yield* fileSystem.makeDirectory(path.dirname(filePath), { recursive: true });
    yield* fileSystem.writeFileString(filePath, content);
  }
  const memory = yield* ProjectMemoryStore.make({
    t3Home,
    isWorkspaceWritable: () => Effect.succeed(false),
  });
  const workspace: ProjectKnowledge.ProjectKnowledgeWorkspace = {
    workspaceRoot,
    memory: {
      projectId: ProjectId.make("project-knowledge-test"),
      workspaceRoot,
      threadId: ThreadId.make("thread-project-knowledge"),
      actor: "root",
    },
  };
  const knowledge = yield* ProjectKnowledge.make.pipe(
    Effect.provideService(ProjectMemoryStore.ProjectMemoryStore, memory),
  );
  return { knowledge, memory, workspace };
});

it.layer(layer)((it) => {
  it.effect("finds, places and maps files of the live workspace without secrets", () =>
    Effect.gen(function* () {
      const { knowledge, workspace } = yield* setup;

      const found = yield* knowledge.find(workspace, { query: "authentication" });
      expect(found.files.map((file) => file.path)).toEqual([
        "src/auth/PairingTokens.ts",
        "src/auth/SessionStore.ts",
        "src/auth/AGENTS.md",
      ]);
      expect(found.areas[0]).toEqual({ path: "src/auth", files: 3 });

      const placed = yield* knowledge.place(workspace, { description: "new auth helper" });
      expect(placed.placements[0]?.directory).toBe("src/auth");
      expect(placed.placements[0]?.rules).toEqual(["src/auth/AGENTS.md", "AGENTS.md"]);

      const map = yield* knowledge.map(workspace, { depth: 2 });
      expect(map.entries.map((entry) => [entry.path, entry.files])).toEqual([
        ["src", 6],
        ["src/auth", 3],
        ["src/ui", 3],
      ]);
      expect(map.files).toEqual(["AGENTS.md", "package.json"]);

      const failure = yield* Effect.flip(
        knowledge.find(workspace, { query: "auth", path: "../outside" }),
      );
      expect(failure.reason).toBe("invalid_path");
    }),
  );

  it.effect(
    "connects keywords through a single file, records source lines and follows imports in either direction",
    () =>
      Effect.gen(function* () {
        const { knowledge, workspace } = yield* setup;
        const initial = yield* knowledge.graph(workspace, {});
        expect(initial.nodes.some((n) => n.label === "session")).toBe(true);
        expect(initial.edges).toContainEqual({
          source: "keyword:session",
          target: "file:src/auth/SessionStore.ts",
          kind: "symbol",
          evidence: "SessionStore",
          line: 1,
        });
        const edge = {
          source: "file:src/ui/Card.tsx",
          target: "file:src/ui/Button.tsx",
          kind: "import",
          line: 1,
        };
        expect(initial.edges).toContainEqual(edge);
        for (const file of ["src/ui/Card.tsx", "src/ui/Button.tsx"]) {
          expect((yield* knowledge.graph(workspace, { file })).edges).toContainEqual(edge);
        }
        for (const key of ["login", "sessions"]) {
          yield* knowledge.saveNote(workspace, {
            key: ProjectMemoryStableKey.make(key),
            text: "#renewal uses this store.",
            paths: ["src/auth/SessionStore.ts", "src/gone.ts"],
          });
        }
        const aliases = yield* knowledge.find(workspace, { query: "renewal" });
        expect(aliases.files[0]?.keywords).toEqual(
          expect.arrayContaining(["login", "sessions", "renewal"]),
        );
        const graph = yield* knowledge.graph(workspace, { query: "login" });
        expect(graph.nodes.filter((node) => node.path === "src/auth/SessionStore.ts")).toHaveLength(
          1,
        );
        const terms = graph.edges
          .filter((e) => e.kind === "note" && e.target === "file:src/auth/SessionStore.ts")
          .map((e) => e.source);
        expect(terms).toEqual(
          expect.arrayContaining(["keyword:login", "keyword:sessions", "keyword:renewal"]),
        );
        expect(graph.nodes.some((node) => node.path === "src/gone.ts")).toBe(false);
        for (const file of ["../outside.ts", ".env", "src/gone.ts"]) {
          expect((yield* Effect.flip(knowledge.graph(workspace, { file }))).reason).toBe(
            "invalid_path",
          );
        }
        const scoped = yield* knowledge.graph(workspace, { path: "src/ui" });
        expect(scoped.nodes.filter((n) => n.path).every((n) => n.path?.startsWith("src/ui/"))).toBe(
          true,
        );
      }),
  );

  it.effect(
    "keeps explicit links between topics even without a file and removes them with the note",
    () =>
      Effect.gen(function* () {
        const { knowledge, workspace } = yield* setup;
        const key = ProjectMemoryStableKey.make("sign-in-flow");
        yield* knowledge.saveNote(workspace, {
          key,
          text: "#sign-in leads to #renewal.",
          paths: [],
        });
        const graph = yield* knowledge.graph(workspace, { query: "renewal" });
        expect(graph.edges).toContainEqual({
          source: "keyword:sign-in",
          target: "keyword:renewal",
          kind: "related",
          evidence: key,
        });
        yield* knowledge.deleteNote(workspace, { key });
        expect(
          (yield* knowledge.graph(workspace, {})).edges.some((edge) => edge.kind === "related"),
        ).toBe(false);
      }),
  );

  it.effect("keeps notes in project memory and reports paths that no longer exist", () =>
    Effect.gen(function* () {
      const { knowledge, memory, workspace } = yield* setup;
      const key = ProjectMemoryStableKey.make("auth");

      const saved = yield* knowledge.saveNote(workspace, {
        key,
        text: "Login and sessions.",
        paths: ["./src/auth/", "src/gone.ts"],
      });
      expect(saved).toEqual({
        key,
        text: "Login and sessions.",
        paths: ["src/auth", "src/gone.ts"],
        missingPaths: ["src/gone.ts"],
      });

      const login = yield* knowledge.find(workspace, { query: "login" });
      expect(login.notes.map((note) => note.key)).toEqual([key]);
      expect(login.files[0]?.path.startsWith("src/auth/")).toBe(true);

      const map = yield* knowledge.map(workspace, { path: "src", depth: 1 });
      expect(map.entries.find((entry) => entry.path === "src/auth")?.noteKeys).toEqual([key]);

      // Other project memory is not a note and cannot be deleted from here.
      yield* memory.save(workspace.memory, {
        projectId: workspace.memory.projectId,
        section: "known-pitfalls",
        key: ProjectMemoryStableKey.make("pitfall"),
        content: "Unrelated.",
        verified: true,
        sourceThreadId: workspace.memory.threadId,
      });
      expect(
        yield* knowledge.deleteNote(workspace, { key: ProjectMemoryStableKey.make("pitfall") }),
      ).toEqual({ deleted: false });
      expect(yield* knowledge.deleteNote(workspace, { key })).toEqual({ deleted: true });
      expect(yield* knowledge.notes(workspace)).toEqual({ notes: [], writable: true });

      const child = { ...workspace, memory: { ...workspace.memory, actor: "child" as const } };
      expect((yield* knowledge.notes(child)).writable).toBe(false);
      const refused = yield* Effect.flip(
        knowledge.saveNote(child, { key, text: "Nope.", paths: [] }),
      );
      expect(refused.reason).toBe("write_forbidden");
    }),
  );
});
