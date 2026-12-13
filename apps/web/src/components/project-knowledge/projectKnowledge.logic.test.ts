import {
  knowledgeNeighbours,
  knowledgePath,
} from "@t3tools/client-runtime/state/project-knowledge";
import type { ProjectKnowledgeGraphResult } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  deriveNoteKey,
  isValidNoteKey,
  parseNotePaths,
  knowledgeLayout,
} from "./projectKnowledge.logic";

describe("deriveNoteKey", () => {
  it.each([
    ["Sign-in and sessions live in the auth folder", "sign-in-and-sessions-live"],
    ["Über die Anmeldung: siehe auth/", "uber-die-anmeldung-siehe-auth"],
    ["  ", "note"],
    ["日本語のメモ", "note"],
  ])("derives a key the server accepts from %j", (text, key) => {
    expect(deriveNoteKey(text)).toBe(key);
    expect(isValidNoteKey(deriveNoteKey(text))).toBe(true);
  });
});

describe("parseNotePaths", () => {
  it("keeps workspace-relative paths and rejects ones that leave the workspace", () => {
    expect(parseNotePaths("./apps\\web/src\n apps/server, apps/web/src\n\n")).toEqual({
      paths: ["apps/web/src", "apps/server"],
      invalid: [],
      tooMany: false,
    });
    expect(parseNotePaths("/etc/passwd\n../secrets\nC:/Users\napps/ok").invalid).toEqual([
      "/etc/passwd",
      "../secrets",
      "C:/Users",
    ]);
  });
});

it("keeps aliases and same-name files distinct while tracing paths in either direction", () => {
  const graph: ProjectKnowledgeGraphResult = {
    nodes: [
      { id: "a", label: "login", kind: "keyword" },
      { id: "b", label: "session", kind: "keyword" },
      { id: "c", label: "auth.ts", kind: "file", path: "api/auth.ts" },
      { id: "d", label: "auth.ts", kind: "file", path: "web/auth.ts" },
      { id: "e", label: "unconnected", kind: "keyword" },
    ],
    edges: [
      { source: "a", target: "c", kind: "name" },
      { source: "b", target: "c", kind: "note" },
      { source: "d", target: "c", kind: "import", line: 4 },
    ],
    truncated: false,
  };
  expect(knowledgePath(graph, "a", "b")).toEqual(["a", "c", "b"]);
  expect(knowledgePath(graph, "a", "d")).toEqual(["a", "c", "d"]);
  expect(knowledgePath(graph, "e", "d")).toEqual([]);
  expect(knowledgeNeighbours(graph, "c").find((n) => n.other.id === "d")).toMatchObject({
    incoming: true,
    file: "web/auth.ts",
  });
  const layout = knowledgeLayout(graph);
  expect(layout.y.size).toBe(5);
  expect(layout.y.get("c")).not.toBe(layout.y.get("d"));
});
