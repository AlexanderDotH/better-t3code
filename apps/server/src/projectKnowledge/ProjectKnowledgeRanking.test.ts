import { describe, expect, it } from "vite-plus/test";

import type { ProjectKnowledgeNote } from "@t3tools/contracts";

import {
  type ContentLine,
  declarationPattern,
  mentionPattern,
  parseQuery,
  rankFiles,
  strongestAreas,
} from "./ProjectKnowledgeRanking.ts";

const note = (key: string, text: string, paths: ReadonlyArray<string>): ProjectKnowledgeNote =>
  ({ key, text, paths, missingPaths: [] }) as unknown as ProjectKnowledgeNote;

const rankedPaths = (
  query: string,
  candidates: ReadonlyArray<string>,
  options: { lines?: ReadonlyArray<ContentLine>; notes?: ReadonlyArray<ProjectKnowledgeNote> } = {},
) =>
  rankFiles({
    query: parseQuery(query),
    candidates,
    lines: options.lines ?? [],
    notes: options.notes ?? [],
  }).files.map((file) => file.path);

describe("parseQuery", () => {
  it("drops English and German question words and splits identifiers", () => {
    expect(parseQuery("wo wird die Authentifizierung behandelt").terms.map((t) => t.word)).toEqual([
      "authentifizierung",
    ]);
    expect(parseQuery("where is the RightPanelTabs handled?").terms.map((t) => t.word)).toEqual([
      "right",
      "panel",
      "tabs",
    ]);
    expect(parseQuery("agent apps storage").terms.map((t) => t.stem)).toEqual([
      "agent",
      "app",
      "stor",
    ]);
  });
});

describe("rankFiles", () => {
  it("reaches an abbreviated folder from the long word and from its German form", () => {
    const candidates = ["apps/server/src/auth/SessionStore.ts", "apps/web/src/theme/colors.ts"];
    expect(rankedPaths("authentication", candidates)).toEqual([
      "apps/server/src/auth/SessionStore.ts",
    ]);
    expect(rankedPaths("Authentifizierung", candidates)).toEqual([
      "apps/server/src/auth/SessionStore.ts",
    ]);
  });

  it("prefers file names over folders and demotes tests unless the query names them", () => {
    const candidates = [
      "apps/web/src/components/RightPanelTabs.test.tsx",
      "apps/web/src/components/chat/RightPanelSurfaceContent.tsx",
      "apps/web/src/components/RightPanelTabs.tsx",
    ];
    expect(rankedPaths("right panel tabs", candidates)[0]).toBe(
      "apps/web/src/components/RightPanelTabs.tsx",
    );
    expect(rankedPaths("right panel tabs tests", candidates)[0]).toBe(
      "apps/web/src/components/RightPanelTabs.test.tsx",
    );
  });

  it("never returns secrets or private project data", () => {
    expect(
      rankedPaths("auth", ["config/auth.json", ".t3/auth.md", ".env", "src/auth/index.ts"]),
    ).toEqual(["src/auth/index.ts"]);
  });

  it("counts declarations and mentions and shows declaration lines first", () => {
    const query = parseQuery("session");
    const result = rankFiles({
      query,
      candidates: [],
      lines: [
        { path: "src/a.ts", line: 3, text: "// session cleanup", term: 0, declaration: false },
        {
          path: "src/b.ts",
          line: 9,
          text: "export class SessionStore {",
          term: 0,
          declaration: true,
        },
        { path: "src/b.ts", line: 2, text: "const x = session;", term: 0, declaration: false },
      ],
      notes: [],
    });
    expect(result.files.map((file) => file.path)).toEqual(["src/b.ts", "src/a.ts"]);
    expect(result.files[0]?.reasons).toEqual([
      "declares: SessionStore",
      "mentions: session (1 line)",
    ]);
    expect(result.files[0]?.lines.map((line) => line.line)).toEqual([9, 2]);
  });

  it("ranks the file a matching note names first and keeps its folder from flooding the list", () => {
    const notes = [
      note("auth", "Login, pairing and sessions are handled here.", [
        "apps/server/src/auth",
        "apps/server/src/auth/RpcAuthorization.ts",
      ]),
      note("theme", "Colors and fonts.", ["apps/web/src/theme"]),
    ];
    const result = rankFiles({
      query: parseQuery("login"),
      candidates: [
        "apps/web/src/LoginButton.tsx",
        "apps/server/src/auth/a.ts",
        "apps/server/src/auth/b.ts",
        "apps/server/src/auth/c.ts",
        "apps/server/src/auth/d.ts",
        "apps/server/src/auth/LoginThrottle.ts",
        "apps/server/src/auth/RpcAuthorization.ts",
      ],
      lines: [],
      notes,
    });
    expect(result.notes.map((candidate) => candidate.key)).toEqual(["auth"]);
    expect(result.files.map((file) => file.path)).toEqual([
      "apps/server/src/auth/RpcAuthorization.ts",
      "apps/server/src/auth/LoginThrottle.ts",
      "apps/web/src/LoginButton.tsx",
      "apps/server/src/auth/a.ts",
      "apps/server/src/auth/b.ts",
      "apps/server/src/auth/c.ts",
    ]);
    expect(result.files[0]?.reasons[0]).toBe("note: auth");
  });

  it("names the folders holding the most strong matches", () => {
    const files = rankFiles({
      query: parseQuery("auth"),
      candidates: [
        "apps/server/src/auth/a.ts",
        "apps/server/src/auth/b.ts",
        "apps/server/src/auth/c.ts",
        "apps/web/src/authClient.ts",
      ],
      lines: [],
      notes: [],
    }).files;
    expect(strongestAreas(files)[0]).toEqual({ path: "apps/server/src/auth", files: 3 });
  });
});

describe("content patterns", () => {
  it("matches the stem at word starts and camelCase humps only", () => {
    const [term] = parseQuery("storage").terms;
    const mention = new RegExp(mentionPattern(term!));
    expect(mention.test("const agentStore = 1")).toBe(true);
    expect(mention.test("the stored records")).toBe(true);
    expect(mention.test("STORAGE_KEY")).toBe(true);
    expect(mention.test("history")).toBe(false);
    const declaration = new RegExp(declarationPattern(term!));
    expect(declaration.test("export const appStorage = make()")).toBe(true);
    expect(declaration.test("const history = []")).toBe(false);
  });
});
