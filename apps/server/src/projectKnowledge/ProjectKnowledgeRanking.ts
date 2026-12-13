import type {
  ProjectKnowledgeArea,
  ProjectKnowledgeFile,
  ProjectKnowledgeMatchLine,
  ProjectKnowledgeNote,
} from "@t3tools/contracts";

import { commonQueryTokens } from "../projectMemory/ProjectMemoryDocument.ts";
import { isSecretSourcePath } from "./source/SourcePathPolicy.ts";

const QUESTION_WORDS = new Set([
  "add",
  "adding",
  "behandelt",
  "belong",
  "belongs",
  "code",
  "datei",
  "dateien",
  "defined",
  "definiert",
  "es",
  "file",
  "files",
  "find",
  "gehört",
  "gibt",
  "handled",
  "hin",
  "implementiert",
  "implemented",
  "kommt",
  "liegt",
  "live",
  "lives",
  "located",
  "neue",
  "neuen",
  "neuer",
  "neues",
  "new",
  "put",
  "soll",
  "wird",
  "wohin",
]);

const MAX_TERMS = 6;
const MAX_LINE_CHARS = 200;
const MAX_CONTENT_TERMS = 3;
const NOTE_FILLER_FILES = 3;
const NOTE_FILLER_SCORE = 8;

export interface QueryTerm {
  readonly word: string;
  readonly stem: string;
}

export interface RankingQuery {
  readonly terms: ReadonlyArray<QueryTerm>;
  /** Kinds of files the query names, which then are not demoted. */
  readonly named: ReadonlySet<FileKind>;
}

type FileKind = "test" | "translation" | "generated" | "fixture" | "lockfile" | "docs" | "vendored";

const KIND_WORDS: ReadonlyArray<readonly [FileKind, RegExp]> = [
  ["test", /^(?:tests?|spec|specs|testing|vitest|e2e)$/u],
  ["translation", /^(?:i18n|l10n|translations?|locales?|übersetzung(?:en)?|sprachen?)$/u],
  ["generated", /^(?:generated|gen|codegen)$/u],
  ["fixture", /^(?:fixtures?|testdata|mocks?)$/u],
  ["lockfile", /^(?:lock|lockfile|lockfiles)$/u],
  ["docs", /^(?:docs?|documentation|readme|dokumentation|guide|guides)$/u],
  ["vendored", /^(?:vendor|vendored|repos|third|upstream)$/u],
];

function stemOf(word: string): string {
  const rules: ReadonlyArray<readonly [RegExp, string]> = [
    [/ierungen$/u, ""],
    [/ierung$/u, ""],
    [/ungen$/u, ""],
    [/ung$/u, ""],
    [/ations?$/u, ""],
    [/ies$/u, ""],
    [/(?<=\p{L}{4})age$/u, ""],
    [/ing$/u, ""],
    [/(?<=(?:s|x|z|sh|ch))es$/u, ""],
    [/(?<!s)s$/u, ""],
  ];
  for (const [pattern, replacement] of rules) {
    if (!pattern.test(word)) continue;
    const stem = word.replace(pattern, replacement);
    return stem.length >= 3 ? stem : word;
  }
  return word;
}

/** Lowercase words of an identifier, path segment or sentence, with camelCase split. */
export function wordsOf(value: string): ReadonlyArray<string> {
  return (
    value
      .replace(/([\p{Ll}\p{N}])(\p{Lu})/gu, "$1 $2")
      .replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu, "$1 $2")
      .toLowerCase()
      .match(/[\p{L}\p{N}]+/gu) ?? []
  );
}

export function parseQuery(query: string): RankingQuery {
  const named = new Set<FileKind>();
  const terms: QueryTerm[] = [];
  const seen = new Set<string>();
  for (const word of wordsOf(query)) {
    for (const [kind, pattern] of KIND_WORDS) if (pattern.test(word)) named.add(kind);
    if (word.length < 2 || commonQueryTokens.has(word) || QUESTION_WORDS.has(word)) continue;
    const stem = stemOf(word);
    if (seen.has(stem)) continue;
    seen.add(stem);
    terms.push({ word, stem });
  }
  return { terms: terms.slice(0, MAX_TERMS), named };
}

/** How strongly a term matches one word: 1 exact, 0.85 same stem, 0.75 abbreviation, else 0. */
export const ABBREVIATION_MATCH = 0.75;

export function termMatch(term: QueryTerm, word: string): number {
  if (word === term.word) return 1;
  if (word.length >= 3 && (word.startsWith(term.stem) || stemOf(word) === term.stem)) return 0.85;
  if (word.length >= 4 && term.word.startsWith(word)) return ABBREVIATION_MATCH;
  return 0;
}

function bestMatch(term: QueryTerm, words: ReadonlyArray<string>) {
  let best = 0;
  let matched: string | undefined;
  for (const word of words) {
    const score = termMatch(term, word);
    if (score > best) {
      best = score;
      matched = word;
    }
  }
  return { score: best, word: matched };
}

export function fileKind(path: string): FileKind | undefined {
  const lower = path.toLowerCase();
  const segments = lower.split("/");
  const name = segments.at(-1) ?? "";
  if (
    /^(?:pnpm-lock\.yaml|package-lock\.json|yarn\.lock|bun\.lockb?|cargo\.lock|go\.sum|poetry\.lock|gemfile\.lock|composer\.lock)$/u.test(
      name,
    )
  ) {
    return "lockfile";
  }
  if (segments.some((segment) => /^(?:\.repos|vendor|third_party|node_modules)$/u.test(segment))) {
    return "vendored";
  }
  if (
    segments.some((segment) => /(?:fixtures?|testdata|__mocks__)$/u.test(segment)) ||
    /mock/u.test(name)
  ) {
    return "fixture";
  }
  if (
    /\.(?:test|spec|browser\.test|e2e)\.[^.]+$/u.test(name) ||
    /\.testkit\.[^.]+$/u.test(name) ||
    segments.some((segment) => /^(?:__tests__|tests?|e2e)$/u.test(segment))
  ) {
    return "test";
  }
  if (
    segments.some((segment) => /^(?:i18n|l10n|locales?|translations?|lang)$/u.test(segment)) ||
    /\.(?:po|xliff|xlf)$/u.test(name)
  ) {
    return "translation";
  }
  if (
    /(?:^|\.)(?:gen|generated|min)\.[^.]+$/u.test(name) ||
    segments.some((segment) => /^(?:__generated__|generated|\.generated)$/u.test(segment))
  ) {
    return "generated";
  }
  if (/\.(?:md|mdx|txt|rst)$/u.test(name) || segments[0] === "docs") return "docs";
  return undefined;
}

const KIND_FACTOR: Record<FileKind, number> = {
  test: 0.35,
  translation: 0.25,
  generated: 0.25,
  fixture: 0.25,
  lockfile: 0.05,
  docs: 0.6,
  vendored: 0.1,
};

function kindFactor(path: string, query: RankingQuery): number {
  const kind = fileKind(path);
  return kind === undefined || query.named.has(kind) ? 1 : KIND_FACTOR[kind];
}

/** Workspace-relative paths that results never show: secrets and private project data. */
export function isHiddenPath(path: string): boolean {
  return isSecretSourcePath(path) || path.split("/").some((segment) => segment === ".t3");
}

export function pathCovers(notePath: string, path: string): boolean {
  const base = notePath.replace(/\/+$/u, "");
  return base === "" || path === base || path.startsWith(`${base}/`);
}

export interface ContentLine {
  readonly path: string;
  readonly line: number;
  readonly text: string;
  /** Index into `RankingQuery.terms`. */
  readonly term: number;
  readonly declaration: boolean;
}

export interface ScoredFile {
  readonly path: string;
  readonly score: number;
  readonly reasons: ReadonlyArray<string>;
  readonly lines: ReadonlyArray<ProjectKnowledgeMatchLine>;
}

function pathEvidence(path: string, query: RankingQuery) {
  const segments = path.split("/");
  const basename = segments.at(-1) ?? "";
  const nameWords = wordsOf(basename.replace(/\.[^.]+$/u, ""));
  const parentWords = wordsOf(segments.at(-2) ?? "");
  const ancestorWords = wordsOf(segments.slice(0, -2).join(" "));
  let score = 0;
  let matchedTerms = 0;
  let inName = 0;
  const words: string[] = [];
  for (const term of query.terms) {
    const name = bestMatch(term, nameWords);
    const parent = bestMatch(term, parentWords);
    const ancestor = bestMatch(term, ancestorWords);
    // The file name says most about a file, its folder less, the folders above it least.
    const [best, second] = [
      { value: name.score * 10, word: name.word },
      { value: parent.score * 7, word: parent.word },
      { value: ancestor.score * 4, word: ancestor.word },
    ].sort((left, right) => right.value - left.value);
    if (best === undefined || best.value === 0) continue;
    score += best.value + 0.3 * (second?.value ?? 0);
    matchedTerms += 1;
    if (name.score > 0) inName += 1;
    if (best.word !== undefined && !words.includes(best.word)) words.push(best.word);
  }
  if (matchedTerms > 1) score += 6 * (matchedTerms - 1);
  if (inName > 1) score += 8 * (inName - 1);
  return { score, words };
}

const DECLARATION_NAME =
  /\b(?:export|class|function|interface|type|const|def|func|fn|struct|enum|trait)\s+(?:(?:default|async|abstract|class|function|const|type|interface)\s+)*([\p{L}_$][\p{L}\p{N}_$]*)/u;

function trimLine(text: string): string {
  const trimmed = text.trim();
  return trimmed.length > MAX_LINE_CHARS ? `${trimmed.slice(0, MAX_LINE_CHARS - 1)}…` : trimmed;
}

export interface RankInput {
  readonly query: RankingQuery;
  readonly candidates: Iterable<string>;
  readonly lines: ReadonlyArray<ContentLine>;
  readonly notes: ReadonlyArray<ProjectKnowledgeNote>;
  /** Only files below this directory. */
  readonly within?: string;
}

export interface RankResult {
  readonly files: ReadonlyArray<ScoredFile>;
  readonly notes: ReadonlyArray<ProjectKnowledgeNote>;
}

export function noteMatchesTerms(note: ProjectKnowledgeNote, query: RankingQuery): boolean {
  const words = wordsOf(`${note.key} ${note.text} ${note.paths.join(" ")}`);
  return query.terms.some((term) => bestMatch(term, words).score >= 0.85);
}

export function rankFiles(input: RankInput): RankResult {
  const { query } = input;
  const linesByPath = new Map<string, ContentLine[]>();
  for (const line of input.lines) {
    const existing = linesByPath.get(line.path);
    if (existing) existing.push(line);
    else linesByPath.set(line.path, [line]);
  }
  const paths = new Set<string>();
  for (const path of input.candidates) paths.add(path);
  for (const path of linesByPath.keys()) paths.add(path);

  const base = new Map<
    string,
    { score: number; reasons: string[]; lines: ReadonlyArray<ContentLine> }
  >();
  for (const path of paths) {
    if (isHiddenPath(path)) continue;
    if (input.within !== undefined && !pathCovers(input.within, path)) continue;
    const evidence = pathEvidence(path, query);
    const reasons: string[] = [];
    let score = evidence.score;
    if (evidence.words.length > 0) reasons.push(`path: ${evidence.words.join(", ")}`);
    const fileLines = linesByPath.get(path) ?? [];
    const declared = new Set<number>();
    const mentioned = new Map<number, number>();
    for (const line of fileLines) {
      if (line.declaration) declared.add(line.term);
      else mentioned.set(line.term, (mentioned.get(line.term) ?? 0) + 1);
    }
    if (declared.size > 0) {
      score += 6 * declared.size;
      const names = fileLines
        .filter((line) => line.declaration)
        .map((line) => DECLARATION_NAME.exec(line.text)?.[1])
        .filter((name) => name !== undefined);
      const unique = [...new Set(names)].slice(0, 2);
      if (unique.length > 0) reasons.push(`declares: ${unique.join(", ")}`);
    }
    if (mentioned.size > 0) {
      let density = 0;
      let count = 0;
      for (const value of mentioned.values()) {
        density += Math.min(value, 4) * 0.75;
        count += value;
      }
      score += density + (mentioned.size > 1 ? 3 * (mentioned.size - 1) : 0);
      const words = [...mentioned.keys()].map((term) => query.terms[term]?.word).filter(Boolean);
      reasons.push(`mentions: ${words.join(", ")} (${count} ${count === 1 ? "line" : "lines"})`);
    }
    if (score <= 0) continue;
    base.set(path, { score: score * kindFactor(path, query), reasons, lines: fileLines });
  }

  // A folder named after the query that holds many matches is the module being asked about.
  const clusterSizes = new Map<string, number>();
  for (const path of base.keys()) {
    const directory = parentDirectory(path);
    clusterSizes.set(directory, (clusterSizes.get(directory) ?? 0) + 1);
  }
  for (const [path, entry] of base) {
    const directory = parentDirectory(path);
    const size = clusterSizes.get(directory) ?? 0;
    if (size < 3) continue;
    const words = wordsOf(directory.slice(directory.lastIndexOf("/") + 1));
    if (!query.terms.some((term) => bestMatch(term, words).score > 0)) continue;
    entry.score += Math.min(size, 8) * 0.8 * kindFactor(path, query);
  }

  const baseTop = [...base.entries()].sort((left, right) => right[1].score - left[1].score);
  const topPaths = baseTop.slice(0, 10).map(([path]) => path);
  const notes = input.notes.filter(
    (note) =>
      noteMatchesTerms(note, query) ||
      note.paths.some((notePath) => topPaths.some((path) => pathCovers(notePath, path))),
  );
  const directNotes = new Set(
    notes.filter((note) => noteMatchesTerms(note, query)).map((note) => note.key),
  );

  const byRank = (left: ScoredFile, right: ScoredFile) =>
    right.score - left.score ||
    left.path.split("/").length - right.path.split("/").length ||
    left.path.localeCompare(right.path);
  const scored: ScoredFile[] = [];
  // Files that match nothing themselves and only sit in a folder a matching note points at.
  const fillers = new Map<string, ScoredFile[]>();
  for (const path of paths) {
    if (isHiddenPath(path)) continue;
    if (input.within !== undefined && !pathCovers(input.within, path)) continue;
    const entry = base.get(path);
    const covering = notes.filter((note) =>
      note.paths.some((notePath) => pathCovers(notePath, path)),
    );
    let score = entry?.score ?? 0;
    const reasons = [...(entry?.reasons ?? [])];
    let fillerOf: string | undefined;
    if (covering.length > 0) {
      const direct = covering.find((note) => directNotes.has(note.key));
      // A note that names the file itself says more than one that names its folder.
      const named = covering.some((note) =>
        note.paths.some((notePath) => notePath.replace(/\/+$/u, "") === path),
      );
      const boost = named
        ? direct
          ? 40
          : 20
        : entry !== undefined
          ? direct
            ? 25
            : 15
          : direct
            ? NOTE_FILLER_SCORE
            : 0;
      score += boost * kindFactor(path, query);
      reasons.unshift(`note: ${covering.map((note) => note.key).join(", ")}`);
      if (!named && entry === undefined) fillerOf = direct?.key;
    }
    if (score <= 0) continue;
    const file = { path, score, reasons, lines: pickLines(entry?.lines ?? []) };
    if (fillerOf === undefined) scored.push(file);
    else fillers.set(fillerOf, [...(fillers.get(fillerOf) ?? []), file]);
  }
  // A few show what the folder holds; all of them would push real matches out.
  for (const files of fillers.values()) {
    scored.push(...files.sort(byRank).slice(0, NOTE_FILLER_FILES));
  }
  scored.sort(byRank);
  return { files: scored, notes };
}

function parentDirectory(path: string): string {
  const index = path.lastIndexOf("/");
  return index < 0 ? "" : path.slice(0, index);
}

function pickLines(lines: ReadonlyArray<ContentLine>): ReadonlyArray<ProjectKnowledgeMatchLine> {
  const byLine = new Map<number, { text: string; terms: Set<number>; declaration: boolean }>();
  for (const line of lines) {
    const existing = byLine.get(line.line);
    if (existing) {
      existing.terms.add(line.term);
      existing.declaration ||= line.declaration;
    } else {
      byLine.set(line.line, {
        text: line.text,
        terms: new Set([line.term]),
        declaration: line.declaration,
      });
    }
  }
  return [...byLine.entries()]
    .sort(
      ([leftLine, left], [rightLine, right]) =>
        Number(right.declaration) - Number(left.declaration) ||
        right.terms.size - left.terms.size ||
        leftLine - rightLine,
    )
    .slice(0, 2)
    .map(([line, value]) => ({ line, text: trimLine(value.text) }));
}

/** The directories holding the most of the strong results. */
export function strongestAreas(
  files: ReadonlyArray<ScoredFile>,
  limit = 3,
): ReadonlyArray<ProjectKnowledgeArea> {
  const top = files[0]?.score ?? 0;
  const counts = new Map<string, { files: number; score: number }>();
  for (const file of files.slice(0, 40)) {
    if (file.score < top * 0.3) break;
    const directory = file.path.includes("/") ? file.path.slice(0, file.path.lastIndexOf("/")) : "";
    if (directory === "") continue;
    const existing = counts.get(directory) ?? { files: 0, score: 0 };
    counts.set(directory, { files: existing.files + 1, score: existing.score + file.score });
  }
  return [...counts.entries()]
    .sort(([, left], [, right]) => right.files - left.files || right.score - left.score)
    .slice(0, limit)
    .map(([path, value]) => ({ path, files: value.files }));
}

export function toKnowledgeFile(file: ScoredFile): ProjectKnowledgeFile {
  return { path: file.path, reasons: file.reasons.slice(0, 3), lines: file.lines };
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}

/** The text a content search uses for a term: its stem, so plural and verb forms match. */
function contentNeedle(term: QueryTerm): string {
  return term.stem.length >= 4 ? term.stem : term.word;
}

/**
 * Case-sensitive regex for the needle at the start of a word or a camelCase hump, so "stor" finds
 * `storage` and `agentStore` but not `history`.
 */
export function mentionPattern(term: QueryTerm): string {
  const needle = contentNeedle(term);
  const first = needle[0] ?? "";
  const rest = escapeRegExp(needle.slice(1));
  const upper = escapeRegExp(first.toUpperCase());
  const lower = escapeRegExp(first);
  return `(?:\\b[${lower}${upper}]${rest}|[a-z0-9_$]${upper}${rest}|${escapeRegExp(needle.toUpperCase())})`;
}

export function declarationPattern(term: QueryTerm): string {
  return `\\b(?:export|class|function|interface|type|const|def|func|fn|struct|enum|trait)\\s+[\\w$]*?${mentionPattern(term)}`;
}

/** The longest terms carry the most information, so they get the bounded content searches. */
export function contentTerms(query: RankingQuery): ReadonlyArray<number> {
  return query.terms
    .map((term, index) => ({ index, length: term.word.length }))
    .sort((left, right) => right.length - left.length)
    .slice(0, MAX_CONTENT_TERMS)
    .map(({ index }) => index);
}
