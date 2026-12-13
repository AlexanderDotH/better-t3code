import type { ProjectKnowledgeNote, ProjectKnowledgePlacement } from "@t3tools/contracts";

import {
  ABBREVIATION_MATCH,
  type RankingQuery,
  type ScoredFile,
  fileKind,
  isHiddenPath,
  pathCovers,
  termMatch,
  wordsOf,
} from "./ProjectKnowledgeRanking.ts";

const MAX_EXAMPLES = 5;
const CANDIDATE_FILES = 30;

export interface DirectoryCandidate {
  readonly directory: string;
  readonly score: number;
  readonly reasons: ReadonlyArray<string>;
}

function parentOf(path: string): string {
  const index = path.lastIndexOf("/");
  return index < 0 ? "" : path.slice(0, index);
}

function basenameOf(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

function bestWord(query: RankingQuery["terms"][number], words: ReadonlyArray<string>) {
  let score = 0;
  let word: string | undefined;
  for (const candidate of words) {
    const value = termMatch(query, candidate);
    if (value > score) {
      score = value;
      word = candidate;
    }
  }
  return { score, word };
}

/**
 * Scores directories by how well their own name and their location match the description, plus
 * how many of the files `find` ranks for it sit there.
 */
export function rankDirectories(input: {
  readonly query: RankingQuery;
  readonly files: ReadonlyArray<ScoredFile>;
  readonly directories: Iterable<string>;
}): ReadonlyArray<DirectoryCandidate> {
  const candidates = new Set<string>();
  for (const directory of input.directories) candidates.add(directory);
  const mass = new Map<string, { score: number; files: number }>();
  for (const file of input.files.slice(0, CANDIDATE_FILES)) {
    let directory = parentOf(file.path);
    for (let level = 0; level < 3 && directory !== ""; level += 1) {
      candidates.add(directory);
      if (level < 2) {
        const existing = mass.get(directory) ?? { score: 0, files: 0 };
        mass.set(directory, {
          score: existing.score + file.score / (level + 1),
          files: existing.files + 1,
        });
      }
      directory = parentOf(directory);
    }
  }

  const ranked: DirectoryCandidate[] = [];
  for (const directory of candidates) {
    if (directory === "" || isHiddenPath(directory)) continue;
    const kind = fileKind(`${directory}/x.ts`);
    if (kind !== undefined && kind !== "docs" && !input.query.named.has(kind)) continue;
    const nameWords = wordsOf(basenameOf(directory));
    const pathWords = wordsOf(parentOf(directory));
    let score = 0;
    let matched = 0;
    const nameHits: string[] = [];
    const pathHits: string[] = [];
    for (const term of input.query.terms) {
      const name = bestWord(term, nameWords);
      const path = bestWord(term, pathWords);
      if (name.score > 0) {
        // An abbreviation such as `tool` for "toolkit" says less about a folder than its full name.
        score += name.score <= ABBREVIATION_MATCH ? 4 : name.score * 10;
        matched += 1;
        if (name.word !== undefined) nameHits.push(name.word);
      } else if (path.score > 0) {
        score += path.score * 4;
        matched += 1;
        if (path.word !== undefined) pathHits.push(path.word);
      }
    }
    const fileMass = mass.get(directory);
    if (nameHits.length === 0 && fileMass === undefined) continue;
    if (matched > 1) score += 6 * (matched - 1);
    if (fileMass !== undefined) score += Math.min(fileMass.score, 40) * 0.1;
    score -= directory.split("/").length * 0.05;
    const reasons: string[] = [];
    if (nameHits.length > 0) reasons.push(`folder name: ${[...new Set(nameHits)].join(", ")}`);
    if (pathHits.length > 0) reasons.push(`path: ${[...new Set(pathHits)].join(", ")}`);
    if (fileMass !== undefined) {
      reasons.push(`${fileMass.files} matching ${fileMass.files === 1 ? "file" : "files"}`);
    }
    ranked.push({ directory, score, reasons });
  }
  return ranked.sort(
    (left, right) => right.score - left.score || left.directory.localeCompare(right.directory),
  );
}

function joinList(items: ReadonlyArray<string>): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}

function singular(name: string): string {
  if (/ies$/u.test(name)) return `${name.slice(0, -3)}y`;
  if (/(?:s|x|z|ch|sh)es$/u.test(name)) return name.slice(0, -2);
  if (/[^s]s$/u.test(name)) return name.slice(0, -1);
  return name;
}

function isTestName(name: string): boolean {
  return /\.(?:test|spec)\.[^.]+$/u.test(name) || /\.browser\.test\.[^.]+$/u.test(name);
}

function caseStyle(stem: string): string | undefined {
  if (/^[A-Z][A-Za-z0-9]*$/u.test(stem)) return "PascalCase";
  if (/^[a-z][a-z0-9]*(?:[A-Z][a-z0-9]*)+$/u.test(stem)) return "camelCase";
  if (/^[a-z0-9]+(?:-[a-z0-9]+)+$/u.test(stem)) return "kebab-case";
  if (/^[a-z0-9]+(?:_[a-z0-9]+)+$/u.test(stem)) return "snake_case";
  if (/^[a-z][a-z0-9]*$/u.test(stem)) return "lowercase";
  return undefined;
}

function mostCommon<A>(values: ReadonlyArray<A>): { value: A; count: number } | undefined {
  const counts = new Map<A, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  let best: { value: A; count: number } | undefined;
  for (const [value, count] of counts) if (!best || count > best.count) best = { value, count };
  return best;
}

interface DirectoryShape {
  readonly pattern: string;
  readonly representatives: ReadonlyArray<string>;
}

/** Describes how files in `directory` are named, from the files below it (workspace-relative). */
export function describeDirectory(
  directory: string,
  filesBelow: ReadonlyArray<string>,
): DirectoryShape {
  const prefix = directory === "" ? "" : `${directory}/`;
  const direct: string[] = [];
  const folders = new Map<string, string[]>();
  for (const path of filesBelow) {
    if (!path.startsWith(prefix)) continue;
    const rest = path.slice(prefix.length);
    const slash = rest.indexOf("/");
    if (slash < 0) {
      direct.push(rest);
      continue;
    }
    const folder = rest.slice(0, slash);
    const inner = rest.slice(slash + 1);
    if (inner.includes("/")) continue;
    const existing = folders.get(folder);
    if (existing) existing.push(inner);
    else folders.set(folder, [inner]);
  }

  if (folders.size >= 3 && folders.size >= direct.length / 2) {
    const nameCounts = new Map<string, number>();
    let withTests = 0;
    for (const names of folders.values()) {
      if (names.some(isTestName)) withTests += 1;
      for (const name of new Set(names.filter((candidate) => !isTestName(candidate)))) {
        nameCounts.set(name, (nameCounts.get(name) ?? 0) + 1);
      }
    }
    const common = [...nameCounts.entries()]
      .filter(([, count]) => count >= Math.max(2, folders.size * 0.5))
      .sort(
        ([leftName, left], [rightName, right]) => right - left || leftName.localeCompare(rightName),
      )
      .slice(0, 3)
      .map(([name]) => name);
    if (common.length > 0) {
      const items = [...common, ...(withTests >= folders.size * 0.5 ? ["tests"] : [])];
      const representatives = [...folders.entries()]
        .filter(([, names]) => common.every((name) => names.includes(name)))
        .slice(0, 2)
        .flatMap(([folder]) => common.map((name) => `${prefix}${folder}/${name}`));
      return {
        pattern: `one folder per ${singular(basenameOf(directory) || "module")} with ${joinList(items)}`,
        representatives,
      };
    }
  }

  const sources = direct.filter((name) => !isTestName(name) && !name.startsWith("."));
  if (sources.length < 2)
    return { pattern: "", representatives: sources.map((name) => prefix + name) };
  const stemOf = (name: string) =>
    name.slice(0, name.indexOf(".") < 0 ? name.length : name.indexOf("."));
  const extensionOf = (name: string) =>
    name.includes(".") ? name.slice(name.lastIndexOf(".")) : "";
  const style = mostCommon(sources.map((name) => caseStyle(stemOf(name)) ?? "mixed"));
  const extension = mostCommon(sources.map(extensionOf));
  if (!style || style.value === "mixed" || style.count <= sources.length / 2 || !extension) {
    return {
      pattern: "",
      representatives: sources.slice(0, MAX_EXAMPLES).map((name) => prefix + name),
    };
  }
  const typical = sources.filter(
    (name) => caseStyle(stemOf(name)) === style.value && extensionOf(name) === extension.value,
  );
  const tested = typical.filter((name) =>
    direct.some((candidate) => isTestName(candidate) && candidate.startsWith(`${stemOf(name)}.`)),
  ).length;
  const testExtension = mostCommon(
    direct.filter(isTestName).map((name) => name.slice(name.indexOf(".", stemOf(name).length))),
  );
  const leading = mostCommon(typical.map((name) => wordsOf(stemOf(name))[0] ?? ""));
  const trailing = mostCommon(typical.map((name) => wordsOf(stemOf(name)).at(-1) ?? ""));
  const affix =
    leading && leading.value.length > 2 && leading.count >= Math.max(3, typical.length * 0.4)
      ? `, often starting with ${capitalize(leading.value, style.value)}`
      : trailing && trailing.value.length > 2 && trailing.count >= Math.max(3, typical.length * 0.4)
        ? `, often ending in ${capitalize(trailing.value, style.value)}`
        : "";
  const tests =
    tested >= Math.max(1, typical.length * 0.3) && testExtension
      ? ` with a ${testExtension.value} beside it`
      : "";
  return {
    pattern: `${style.value}${extension.value}${tests}${affix}`,
    representatives: typical.map((name) => prefix + name),
  };
}

function capitalize(word: string, style: string): string {
  return style === "PascalCase" || style === "camelCase"
    ? `${word[0]?.toUpperCase() ?? ""}${word.slice(1)}`
    : word;
}

/**
 * A folder named with the plural of what is being added, whose files follow one pattern, is
 * where the next one goes.
 */
export function placementScore(
  query: RankingQuery,
  candidate: DirectoryCandidate,
  filesBelow: ReadonlyArray<string>,
): number {
  const words = wordsOf(basenameOf(candidate.directory));
  const collection =
    words.length === 1 && query.terms.some((term) => termMatch(term, words[0]!) >= 0.85);
  const shape = describeDirectory(candidate.directory, filesBelow);
  return candidate.score + (collection ? 6 : 0) + (shape.pattern === "" ? 0 : 3);
}

export function placementFor(input: {
  readonly candidate: DirectoryCandidate;
  readonly filesBelow: ReadonlyArray<string>;
  readonly rankedFiles: ReadonlyArray<ScoredFile>;
  readonly rules: ReadonlyArray<string>;
  readonly notes: ReadonlyArray<ProjectKnowledgeNote>;
}): ProjectKnowledgePlacement {
  const { directory } = input.candidate;
  const shape = describeDirectory(directory, input.filesBelow);
  const ranked = input.rankedFiles
    .filter((file) => pathCovers(directory, file.path) && !isTestName(basenameOf(file.path)))
    .filter((file) => file.path.slice(directory.length + 1).split("/").length <= 2)
    .slice(0, 3)
    .map((file) => file.path);
  const examples = [...new Set([...ranked, ...shape.representatives])].slice(0, MAX_EXAMPLES);
  const notes = input.notes.filter((note) =>
    note.paths.some((path) => pathCovers(path, directory) || pathCovers(directory, path)),
  );
  return {
    directory,
    examples,
    pattern: shape.pattern,
    rules: input.rules,
    notes,
    reasons: input.candidate.reasons,
  };
}

/** `AGENTS.md` and `CLAUDE.md` paths that could apply to `directory`, nearest first. */
export function instructionFileCandidates(directory: string): ReadonlyArray<string> {
  const segments = directory === "" ? [] : directory.split("/");
  const result: string[] = [];
  for (let length = segments.length; length >= 0; length -= 1) {
    const base = segments.slice(0, length).join("/");
    for (const name of ["AGENTS.md", "CLAUDE.md"])
      result.push(base === "" ? name : `${base}/${name}`);
  }
  return result;
}
