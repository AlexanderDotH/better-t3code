import type {
  ProjectKnowledgeFile,
  ProjectKnowledgeGraphEdge,
  ProjectKnowledgeGraphNode,
  ProjectKnowledgeGraphResult,
  ProjectKnowledgeNote,
} from "@t3tools/contracts";

import {
  fileKind,
  noteMatchesTerms,
  parseQuery,
  pathCovers,
  termMatch,
  wordsOf,
} from "./ProjectKnowledgeRanking.ts";
import { extractSourceImports, extractSourceSymbols } from "./source/SourceAnalysis.ts";
import { isEligibleSourceFile } from "./source/SourcePathPolicy.ts";
import { redactSecrets } from "./source/SecretRedaction.ts";

export const GRAPH_FILE_LIMIT = 12;
const KEYWORD_LIMIT = 18;
const GENERIC = new Set(
  `src lib app apps main index test tests spec js ts components features packages services client server
   util utils shared types common internal default get set use make create new data const export props
   item items value values for from with and the context input output key error options line text lines
   result return callback handler self this tmp let current next previous config type ref read write add
   array effect yield true false async function class`.split(/\s+/u),
);

export function graphPath(path: string) {
  return (
    path.length <= 512 &&
    !/^(?:\/|[a-z]:)|[\\\p{Cc}]/iu.test(path) &&
    !path.split("/").some((part) => !part || part === "." || part === "..") &&
    isEligibleSourceFile(path) &&
    fileKind(path) !== "lockfile" &&
    redactSecrets(path) === path
  );
}

function pathTokens(path: string) {
  const parts = path.split("/");
  const name = parts.pop()!.replace(/\.[^.]+$/u, "");
  return [...new Set(wordsOf(name + " " + (parts.at(-1) ?? "")))].filter(useful);
}

function useful(word: string) {
  return word.length >= 3 && word.length <= 48 && !GENERIC.has(word) && /\p{L}/u.test(word);
}

/** Show several areas, with a second file per area to expose shared vocabulary. */
export function overviewFiles(files: readonly string[], notes: readonly ProjectKnowledgeNote[]) {
  const paths = new Set<string>();
  const inventory = new Set(files);
  for (const note of notes) {
    for (const path of note.paths) {
      if (paths.size >= GRAPH_FILE_LIMIT / 2) break;
      const match = inventory.has(path) ? path : files.find((file) => pathCovers(path, file));
      if (match) paths.add(match);
    }
    if (paths.size >= GRAPH_FILE_LIMIT / 2) break;
  }
  const groups = new Map<string, string[]>();
  const candidates = files.filter((path) => !fileKind(path) && pathTokens(path).length > 0).sort();
  for (const path of candidates) {
    const group = path.slice(0, Math.max(0, path.lastIndexOf("/")));
    const bucket = groups.get(group) ?? [];
    bucket.push(path);
    groups.set(group, bucket);
  }
  const ranked = [...groups.entries()].sort(
    ([a, x], [b, y]) => y.length - x.length || a.localeCompare(b),
  );
  const areas = new Set<string>();
  for (const [dir, bucket] of ranked) {
    const area = dir.split("/").slice(0, 2).join("/");
    if (areas.has(area)) continue;
    areas.add(area);
    for (const file of bucket.slice(0, 2)) paths.add(file);
    if (paths.size >= GRAPH_FILE_LIMIT) break;
  }
  for (const file of [...candidates, ...files]) {
    if (paths.size >= GRAPH_FILE_LIMIT) break;
    paths.add(file);
  }
  return [...paths].slice(0, GRAPH_FILE_LIMIT);
}

function tags(note: ProjectKnowledgeNote) {
  return [
    ...new Set(
      Array.from(
        redactSecrets(note.text).matchAll(/(?:^|\s)#([\p{L}][\p{L}\p{N}_.:/-]{1,79})/gu),
        (match) => match[1]!.replace(/[.:/-]+$/u, "").toLowerCase(),
      ),
    ),
  ].slice(0, 8);
}

export function noteKeywords(file: string, notes: readonly ProjectKnowledgeNote[]) {
  const links = new Map<string, string>();
  for (const note of notes) {
    if (!note.paths.some((path) => !note.missingPaths.includes(path) && pathCovers(path, file)))
      continue;
    if (note.key.length > 96 || redactSecrets(note.key) !== note.key) continue;
    links.set(note.key.toLowerCase(), note.key);
    for (const term of tags(note)) {
      if (!links.has(term)) links.set(term, note.key);
    }
  }
  return links;
}

export interface GraphSource {
  path: string;
  content: string;
  lines: ProjectKnowledgeFile["lines"];
}

export function localImports(file: GraphSource, inventory: ReadonlySet<string>) {
  const imports = new Map<string, number>();
  const lines = file.content.split("\n");
  for (const { specifier, line } of extractSourceImports(file)) {
    if (/^\s*(?:\/\/|\/\*|\*|#)/u.test(lines[line - 1] ?? "")) continue;
    if (!/^\.\.?\//u.test(specifier)) continue;
    const parts = file.path.split("/").slice(0, -1);
    let outside = false;
    for (const part of specifier.split("/")) {
      if (part === "..") {
        if (parts.pop() === undefined) {
          outside = true;
          break;
        }
      } else if (part && part !== ".") parts.push(part);
    }
    if (outside) continue;
    const base = parts.join("/");
    const stem = base.replace(/\.jsx?$/u, "");
    const path = [
      base,
      ...["ts", "tsx", "js", "jsx", "mjs", "vue"].flatMap((ext) => [
        stem + "." + ext,
        base + "/index." + ext,
      ]),
    ].find((name) => inventory.has(name));
    if (path && path !== file.path && !imports.has(path)) imports.set(path, line);
  }
  return imports;
}

type Evidence = Omit<ProjectKnowledgeGraphEdge, "source" | "target">;
const priority = { note: 5, symbol: 4, mention: 3, name: 2, import: 1, related: 5 } as const;

/** A path identifies a file, never a topic. Preserve separate keywords even for identical path sets. */
export function projectGraph(input: {
  sources: readonly GraphSource[];
  notes: readonly ProjectKnowledgeNote[];
  query: string;
  truncated: boolean;
}): ProjectKnowledgeGraphResult {
  const { sources, notes } = input;
  const query = parseQuery(input.query);
  const terms = query.terms;
  const files = new Set(sources.map((file) => file.path));
  const vocabulary = new Map<string, Map<string, Evidence>>();
  const imports: ProjectKnowledgeGraphEdge[] = [];
  const fileId = (path: string) => "file:" + path;
  const termId = (term: string) => "keyword:" + term;
  for (const file of sources) {
    const link = (word: string, evidence: Evidence) => {
      const term = word.toLowerCase();
      if (!term || term.length > 96 || redactSecrets(term) !== term) return;
      const links = vocabulary.get(term) ?? new Map<string, Evidence>();
      const current = links.get(file.path);
      if (!current || priority[evidence.kind] > priority[current.kind])
        links.set(file.path, evidence);
      vocabulary.set(term, links);
    };
    for (const [term, key] of noteKeywords(file.path, notes)) {
      link(term, { kind: "note", evidence: key });
    }
    for (const token of pathTokens(file.path)) link(token, { kind: "name" });
    const pathWords = wordsOf(file.path);
    for (const term of terms) {
      if (pathWords.some((w) => termMatch(term, w) > 0)) link(term.word, { kind: "name" });
      const hit = file.lines.find((l) => wordsOf(l.text).some((w) => termMatch(term, w) >= 0.85));
      if (hit) link(term.word, { kind: "mention", line: hit.line });
    }
    const sourceLines = file.content.split("\n");
    for (const { name, line } of extractSourceSymbols(file)) {
      if (/^\s+(?:const|let|var)\s/u.test(sourceLines[line - 1] ?? "")) continue;
      if (name.length > 100 || redactSecrets(name) !== name) continue;
      for (const token of wordsOf(name).filter(useful))
        link(token, { kind: "symbol", line, evidence: name });
    }
    for (const [path, line] of localImports(file, files)) {
      imports.push({ source: fileId(file.path), target: fileId(path), kind: "import", line });
    }
  }

  // A note without paths can explicitly link concepts, even before a file exists.
  const associations = new Map<string, ProjectKnowledgeGraphEdge>();
  for (const note of notes) {
    if (
      note.paths.length ||
      (input.query && !noteMatchesTerms(note, query)) ||
      note.key.length > 96 ||
      redactSecrets(note.key) !== note.key
    )
      continue;
    const [first, ...others] = tags(note);
    if (!first) continue;
    for (const other of others) {
      const pair = [first, other].sort();
      const id = pair.join("|");
      if (!associations.has(id))
        associations.set(id, {
          source: termId(first),
          target: termId(other),
          kind: "related",
          evidence: note.key,
        });
      for (const term of pair) if (!vocabulary.has(term)) vocabulary.set(term, new Map());
    }
  }
  const requested = new Set(terms.map((term) => term.word));
  const tagged = new Set([...associations.values()].flatMap((edge) => [edge.source, edge.target]));
  const score = (keyword: string, links: Map<string, Evidence>) =>
    (requested.has(keyword) ? 100 : 0) +
    (tagged.has(termId(keyword)) || [...links.values()].some((e) => e.kind === "note") ? 50 : 0) +
    links.size * 3 +
    Math.max(0, ...[...links.values()].map((e) => priority[e.kind]));
  const ranked = [...vocabulary]
    .map(([word, links]) => ({ word, links, score: score(word, links) }))
    .sort((a, b) => b.score - a.score);
  const chosen = new Set(
    ranked
      .filter((t) => t.score >= 50)
      .slice(0, KEYWORD_LIMIT)
      .map((t) => t.word),
  );
  for (const path of files) {
    if (chosen.size >= KEYWORD_LIMIT) break;
    const best = ranked.find((t) => t.links.has(path));
    if (best) chosen.add(best.word);
  }
  for (const { word } of ranked) {
    if (chosen.size >= KEYWORD_LIMIT) break;
    chosen.add(word);
  }
  const nodes: ProjectKnowledgeGraphNode[] = [];
  const edges: ProjectKnowledgeGraphEdge[] = [];
  const count = new Map<string, number>();
  const visible = new Set([...chosen].map(termId));
  const associated = [...associations.values()]
    .filter((edge) => visible.has(edge.source) && visible.has(edge.target))
    .slice(0, KEYWORD_LIMIT);
  const connected = new Set(associated.flatMap((edge) => [edge.source, edge.target]));
  for (const { word, links } of ranked) {
    if (!chosen.has(word)) continue;
    const before = edges.length;
    for (const [path, evidence] of links) {
      const current = count.get(path) ?? 0;
      if (current >= 4 && evidence.kind !== "note" && !requested.has(word)) continue;
      edges.push({ source: termId(word), target: fileId(path), ...evidence });
      count.set(path, current + 1);
    }
    if (edges.length > before || connected.has(termId(word)))
      nodes.push({ id: termId(word), kind: "keyword", label: word });
  }
  for (const path of files)
    nodes.push({ id: fileId(path), kind: "file", label: path.split("/").at(-1)!, path });
  return {
    nodes,
    edges: [...edges, ...imports, ...associated],
    truncated:
      input.truncated ||
      nodes.length - files.size < vocabulary.size ||
      associated.length < associations.size,
  };
}
