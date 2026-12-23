#!/usr/bin/env node
// Finds fork code that a merge with upstream dropped, and keeps the fork's share of upstream's own
// files from growing. Conflict markers show a third of the losses at most: the other lines vanish
// where upstream moved or rewrote the code around them.
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { Command, Flag } from "effect/cli";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import { git, gitLines } from "./check-changed.ts";
import { listFiles } from "./betterT3/sourceScan.ts";

const VENDORED = ":(exclude).repos";
const GENERATED =
  /(^|\/)(pnpm-lock\.yaml|_generated\/|third-party-licenses\/)|\.gen\.ts$|_generated/;
const TRANSLATION = /\/i18n\/translations\//;
const TEST = /\.(test|spec)\.|(^|\/)(tests?|testkit|testing|fixtures|__tests__)\//;
const FORK_FOLDER = /better-?t3/i;
const BUDGET_FILE = "scripts/fork-distance-budget.json";

class DistanceError extends Schema.TaggedError<DistanceError>()("DistanceError", {
  message: Schema.String,
}) {}

interface Hunk {
  readonly file: string;
  /** Where the lines are in the fork, with the declaration around them. */
  readonly position: string;
  readonly removedAt: number;
  readonly removed: number;
  readonly addedAt: number;
  readonly added: number;
}

export const parseHunks = (diff: string): Array<Hunk> => {
  const hunks: Array<Hunk> = [];
  let file = "";
  let isHeader = false;
  for (const line of diff.split("\n")) {
    if (line.startsWith("diff --git ")) isHeader = true;
    // A deleted file has no new side, so the old name counts.
    else if (isHeader && /^(---|\+\+\+) [ab]\//.test(line)) file = line.slice(6);
    const [, removedAt, removed = "1", addedAt, added = "1", context = ""] =
      /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@ ?(.*)$/.exec(line) ?? [];
    if (removedAt === undefined) continue;
    isHeader = false;
    hunks.push({
      file,
      position: `+${addedAt}${added === "1" ? "" : `,${added}`} ${context}`.trim(),
      removedAt: Number(removedAt),
      removed: Number(removed),
      addedAt: Number(addedAt),
      added: Number(added),
    });
  }
  return hunks;
};

const IMPORT = /^import\s[\w\s{},*$]*?\bfrom\s*["'][^"'\n]+["'];?/gm;
/** The compiler reports a missing import, and one whose user is gone says nothing new. */
const withoutImports = (text: string) =>
  text.replace(IMPORT, (statement) => statement.replace(/[^\n]/g, ""));

/** Indentation and wrapping change whenever code moves. */
const keyOf = (line: string) => line.replace(/\s+/g, "");
/** Brackets, `return null;` and the like say nothing about where code went. */
const isTelling = (key: string) =>
  key.length > 7 &&
  /\w{3}/.test(key) &&
  !/^(return(null|undefined|true|false)?;|<\/\w+>)$/.test(key);
/** `environmentId,` stands in many places. A long line in two places is the same code. */
const isUnique = (key: string) => key.length > 24;

type Counts = Map<string, number>;
const countKeys = (text: string): Counts => {
  const counts: Counts = new Map();
  for (const line of text.split("\n")) {
    const key = keyOf(line);
    if (isTelling(key)) counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
};
const get = (counts: Counts | undefined, key: string) => counts?.get(key) ?? 0;

/** What a three-way merge leaves of a line that occurs this often on each side. */
const mergedCount = (key: string, base: number, fork: number, upstream: number) => {
  const [ours, theirs] = [fork - base, upstream - base];
  if (ours > 0 && theirs > 0 && isUnique(key)) return base + Math.max(ours, theirs);
  if (ours < 0 && theirs < 0) return base + Math.min(ours, theirs);
  return Math.max(0, base + ours + theirs);
};

interface Tree {
  readonly texts: ReadonlyMap<string, string>;
  /** Text of a file without any whitespace, for lines the formatter wrapped differently. */
  readonly squeezed: Map<string, string>;
}

const openTree = Effect.fn("forkDistance.openTree")(function* (root: string, place: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const isFolder = yield* fs.stat(place).pipe(
    Effect.map(({ type }) => type === "Directory"),
    Effect.orElseSucceed(() => false),
  );
  let folder = place;
  if (!isFolder) {
    folder = yield* fs.makeTempDirectoryScoped({ prefix: "fork-distance-" });
    const archive = path.join(folder, "tree.tar");
    yield* git(root, ["archive", "--format=tar", "-o", archive, place, "--", ".", VENDORED]);
    const code = yield* spawner.exitCode(ChildProcess.make("tar", ["-xf", archive, "-C", folder]));
    if (code !== 0) return yield* new DistanceError({ message: `Could not unpack ${place}.` });
    yield* fs.remove(archive);
  }
  const texts = yield* Effect.forEach(
    yield* listFiles(folder),
    (file) =>
      fs.readFileString(path.join(folder, file)).pipe(
        Effect.orElseSucceed(() => ""),
        Effect.map((text) => [file, withoutImports(text)] as const),
      ),
    { concurrency: 64 },
  );
  return { texts: new Map(texts), squeezed: new Map() } satisfies Tree;
});

const textOf = (tree: Tree, files: ReadonlyArray<string>) =>
  files.map((file) => tree.texts.get(file) ?? "").join("\n");

const withoutLastComma = (key: string) => key.replace(/,(?=[)\]}])/g, "");
const countIn = (tree: Tree, files: ReadonlyArray<string>, needle: string) => {
  let count = 0;
  for (const file of files) {
    let text = tree.squeezed.get(file);
    if (text === undefined) {
      text = withoutLastComma(keyOf(tree.texts.get(file) ?? ""));
      tree.squeezed.set(file, text);
    }
    for (let at = text.indexOf(needle); at !== -1; at = text.indexOf(needle, at + needle.length)) {
      count += 1;
    }
  }
  return count;
};

const wordsOf = (line: string) => new Set(line.match(/[A-Za-z_$][\w$]{2,}/g) ?? []);
/** Finds the new line that shares most words with a lost one: often the same line, adapted. */
const makeSimilarity = (lines: ReadonlyArray<{ readonly file: string; readonly line: string }>) => {
  const words = lines.map(({ line }) => wordsOf(line));
  const byWord = new Map<string, Array<number>>();
  words.forEach((some, index) => {
    for (const word of some) byWord.set(word, [...(byWord.get(word) ?? []), index]);
  });
  return (lost: string, isNear: (file: string) => boolean) => {
    const wanted = wordsOf(lost);
    const shared = new Map<number, number>();
    for (const word of wanted) {
      const places = byWord.get(word) ?? [];
      // Such a word is everywhere and would only cost time.
      if (places.length > 400) continue;
      for (const index of places) shared.set(index, (shared.get(index) ?? 0) + 1);
    }
    let best: { readonly file: string; readonly line: string } | undefined;
    let bestScore = 0.6;
    for (const [index, count] of shared) {
      const score = (2 * count) / (wanted.size + words[index]!.size);
      if (score + (isNear(lines[index]!.file) ? 0.1 : 0) < bestScore) continue;
      if (count < 2 && score < 1) continue;
      best = lines[index]!;
      bestScore = score + (isNear(best.file) ? 0.1 : 0);
    }
    return best;
  };
};

type Kind = "missing" | "came back" | "fork file missing" | "fork file changed";
interface Loss {
  readonly kind: Kind;
  readonly file: string;
  readonly now: string;
  readonly position: string;
  readonly total: number;
  /** Fork lines the result does not have. */
  readonly lines: Array<string>;
  /** Upstream lines the fork had removed and the result has again. */
  readonly back: Array<string>;
  /** Files that gained some of the lines: maybe the new home, maybe a coincidence. */
  readonly found: Map<string, number>;
  readonly similar: Array<{ readonly file: string; readonly line: string }>;
}

/** Everything the fork changed that the result no longer shows. */
export const findLosses = Effect.fn("forkDistance.findLosses")(function* (options: {
  readonly root: string;
  readonly base: string;
  readonly fork: string;
  readonly upstream: string;
  readonly result: string;
}) {
  const { root } = options;
  const changesSince = (upstream: string, ...flags: ReadonlyArray<string>) =>
    ["diff", ...flags, options.base, upstream, "--", ".", VENDORED] as const;
  const hunks = parseHunks(
    (yield* git(
      root,
      changesSince(options.fork, "-U0", "--no-renames", "--diff-filter=MD"),
    )).toString(),
  ).filter(({ file }) => !GENERATED.test(file));
  const forkFiles = (yield* gitLines(
    root,
    changesSince(options.fork, "--name-only", "--no-renames", "--diff-filter=A"),
  )).filter((file) => !GENERATED.test(file));
  const renamed = new Map(
    (yield* gitLines(root, [
      "-c",
      "diff.renameLimit=60000",
      ...changesSince(options.upstream, "--name-status", "-M40%", "--diff-filter=R"),
    ])).map((line) => line.split("\t").slice(1) as [string, string]),
  );
  const [base, fork, upstream, result] = yield* Effect.all(
    [options.base, options.fork, options.upstream, options.result].map((place) =>
      openTree(root, place),
    ) as [
      ReturnType<typeof openTree>,
      ReturnType<typeof openTree>,
      ReturnType<typeof openTree>,
      ReturnType<typeof openTree>,
    ],
    { concurrency: 4 },
  );
  const homesOf = (file: string) => [file, ...(renamed.has(file) ? [renamed.get(file)!] : [])];

  const losses: Array<Loss & { readonly keys: Array<string> }> = [];
  const lose = (kind: Kind, file: string, position: string, total: number) => {
    const now = homesOf(file).findLast((home) => result.texts.has(home)) ?? "";
    const found = new Map<string, number>();
    const loss = {
      kind,
      file,
      now,
      position,
      total,
      lines: [],
      back: [],
      found,
      similar: [],
      keys: [],
    };
    losses.push(loss);
    return loss as (typeof losses)[number];
  };

  /** Lines the fork dropped from a file, to look for them in all other files as well. */
  const dropped = new Map<string, Loss>();
  for (const [file, changes] of Map.groupBy(hunks, (hunk) => hunk.file)) {
    const homes = homesOf(file);
    const was = countKeys(textOf(base, [file]));
    const ours = countKeys(textOf(fork, [file]));
    const theirs = countKeys(textOf(upstream, homes));
    const now = countKeys(textOf(result, homes));
    const missing: Counts = new Map();
    const returned: Counts = new Map();
    for (const key of new Set([...was.keys(), ...ours.keys()])) {
      const [before, after] = [get(was, key), get(ours, key)];
      if (before === after) continue;
      const difference = mergedCount(key, before, after, get(theirs, key)) - get(now, key);
      if (after > before && difference > 0) missing.set(key, Math.min(after - before, difference));
      if (after < before && difference < 0)
        returned.set(key, Math.min(before - after, -difference));
    }
    const [baseLines, forkLines] = [base, fork].map((tree) => textOf(tree, [file]).split("\n"));
    for (const { position, removedAt, removed, addedAt, added } of changes) {
      const loss = lose("missing", file, position, added);
      for (const line of forkLines!.slice(addedAt - 1, addedAt - 1 + added)) {
        const key = keyOf(line);
        if (get(missing, key) === 0) continue;
        missing.set(key, get(missing, key) - 1);
        loss.lines.push(line.trim());
        loss.keys.push(key);
      }
      for (const line of baseLines!.slice(removedAt - 1, removedAt - 1 + removed)) {
        const key = keyOf(line);
        if (get(returned, key) > 0) {
          returned.set(key, get(returned, key) - 1);
          loss.back.push(line.trim());
        } else if (isUnique(key) && get(ours, key) < get(was, key)) dropped.set(key, loss);
      }
    }
  }
  // Git moves a fork file along when upstream moved its whole folder.
  const newFiles = Map.groupBy(
    [...result.texts.keys()].filter((file) => !fork.texts.has(file)),
    (file) => file.slice(file.lastIndexOf("/") + 1),
  );
  for (const file of forkFiles) {
    const before = fork.texts.get(file) ?? "";
    const was = countKeys(before);
    if (!result.texts.has(file)) {
      const target = newFiles.get(file.slice(file.lastIndexOf("/") + 1))?.find((candidate) => {
        const there = countKeys(result.texts.get(candidate)!);
        return [...was.keys()].filter((key) => there.has(key)).length > was.size * 0.6;
      });
      if (target !== undefined) renamed.set(file, target);
    }
    const after = homesOf(file)
      .map((home) => result.texts.get(home))
      .findLast((text) => text !== undefined);
    if (before === after) continue;
    const is = countKeys(after ?? "");
    const kind = after === undefined ? "fork file missing" : "fork file changed";
    const loss = lose(kind, file, "whole file", before.split("\n").length);
    for (const line of before.split("\n")) {
      const key = keyOf(line);
      if (get(was, key) <= get(is, key)) continue;
      was.set(key, get(was, key) - 1);
      loss.lines.push(line.trim());
      loss.keys.push(key);
    }
  }

  // A line that is new in a file of the result was put there by the merge.
  const wanted = new Set(losses.flatMap(({ keys }) => keys));
  const gained = new Map<string, Array<string>>();
  const everywhere = new Set<string>();
  for (const text of dropped.size > 0 ? fork.texts.values() : []) {
    for (const key of countKeys(text).keys()) if (dropped.has(key)) everywhere.add(key);
  }
  for (const [file, text] of result.texts) {
    const known = upstream.texts.get(file) ?? fork.texts.get(file) ?? "";
    let before: Counts | undefined;
    for (const [key, count] of countKeys(text)) {
      const loss = dropped.get(key);
      if (loss && !everywhere.has(key) && file !== loss.file) {
        loss.back.push(`${key.slice(0, 160)} (now in ${file})`);
      }
      if (!wanted.has(key)) continue;
      before ??= countKeys(known);
      if (count > get(before, key)) gained.set(key, [...(gained.get(key) ?? []), file]);
    }
  }

  const forkFolders = [...result.texts.keys()].filter(
    (file) => FORK_FOLDER.test(file) && result.texts.get(file) !== fork.texts.get(file),
  );
  const newLines = [...result.texts].flatMap(([file, text]) => {
    const isForkFolder = FORK_FOLDER.test(file);
    if (!isForkFolder && !fork.texts.has(file) && !upstream.texts.has(file)) return [];
    if (wanted.size === 0 || (text === fork.texts.get(file) && !isForkFolder)) return [];
    const before = countKeys([fork, upstream].map((tree) => tree.texts.get(file) ?? "").join("\n"));
    return text
      .split("\n")
      .filter((line) => isTelling(keyOf(line)) && !before.has(keyOf(line)))
      .map((line) => ({ file, line: line.trim() }));
  });
  const findSimilar = makeSimilarity(newLines);
  const open: Array<Loss> = [];
  for (const { keys, ...loss } of losses) {
    const homes = homesOf(loss.file);
    const workspace = loss.file.split("/").slice(0, 2).join("/");
    const folders = forkFolders.filter(
      (file) => file.startsWith(`${workspace}/`) && !homes.includes(file),
    );
    const lines: Array<{ readonly line: string; readonly key: string; places: Array<string> }> = [];
    keys.forEach((key, index) => {
      const places = (gained.get(key) ?? []).filter((file) => !homes.includes(file));
      const needle = withoutLastComma(key.replace(/[,;]$/, ""));
      if (places.length === 0 && needle.length > 11) {
        const expected = mergedCount(
          key,
          countIn(base, [loss.file], needle),
          countIn(fork, [loss.file], needle),
          countIn(upstream, homes, needle),
        );
        if (countIn(result, homes, needle) >= expected) return;
        places.push(
          ...folders.filter(
            (file) => countIn(result, [file], needle) > countIn(fork, [file], needle),
          ),
        );
      }
      lines.push({ line: loss.lines[index]!, key, places });
    });
    // One long line or three short ones make a fork file the new home of the block.
    const weight = new Map<string, number>();
    for (const { key, places } of lines) {
      for (const file of new Set(places)) {
        loss.found.set(file, (loss.found.get(file) ?? 0) + 1);
        weight.set(file, (weight.get(file) ?? 0) + (isUnique(key) ? 3 : 1));
      }
    }
    const isHome = (file: string) => FORK_FOLDER.test(file) && weight.get(file)! >= 3;
    const left = lines.filter(({ places }) => !places.some(isHome)).map(({ line }) => line);
    // A picture or an empty file has no lines to miss.
    if (loss.kind === "fork file missing" && keys.length === 0) left.push("(no text)");
    if (left.length === 0 && loss.back.length === 0) continue;
    for (const line of loss.kind === "fork file missing" ? [] : left) {
      const similar = findSimilar(
        line,
        (file) => homes.includes(file) || file.startsWith(`${workspace}/`),
      );
      if (similar) loss.similar.push(similar);
    }
    open.push({ ...loss, kind: left.length === 0 ? "came back" : loss.kind, lines: left });
  }
  return open;
});

const COLUMNS = [
  "state",
  "kind",
  "area",
  "file",
  "now",
  "hunk",
  "lost",
  "of",
  "lines",
  "came back",
  "found in",
  "similar",
  "decision",
  "evidence",
  "acceptance",
] as const;
type Row = Record<(typeof COLUMNS)[number], string>;
const cell = (text: string) => text.replace(/[\t\r\n]+/g, " ");
const listed = (lines: ReadonlyArray<string>) => cell(lines.join(" ¦ ")).slice(0, 1500);
const idOf = (row: Row) => `${row.file}\t${row.hunk}`;

const toRow = (loss: Loss): Row => ({
  state: "open",
  kind: loss.kind,
  area: loss.file
    .split("/")
    .slice(0, loss.file.includes("/") ? 2 : 1)
    .join("/"),
  file: loss.file,
  now: loss.now === loss.file ? "" : loss.now || "gone",
  hunk: cell(loss.position),
  lost: String(loss.lines.length),
  of: String(loss.total),
  lines: listed(loss.lines),
  "came back": listed(loss.back),
  "found in": [...loss.found]
    .toSorted(([, a], [, b]) => b - a)
    .slice(0, 3)
    .map(([file, count]) => `${file} (${count})`)
    .join(", "),
  similar: listed(
    [...Map.groupBy(loss.similar, ({ file }) => file)]
      .toSorted(([, a], [, b]) => b.length - a.length)
      .slice(0, 3)
      .map(([file, lines]) => `${file} (${lines.length}): ${lines[0]!.line}`),
  ),
  decision: "",
  evidence: "",
  acceptance: "",
});

const readRows = Effect.fn("forkDistance.readRows")(function* (file: string) {
  const fs = yield* FileSystem.FileSystem;
  const [head = "", ...lines] = (yield* fs
    .readFileString(file)
    .pipe(Effect.orElseSucceed(() => ""))).split("\n");
  const names = head.split("\t");
  return lines
    .filter((line) => line !== "")
    .map((line) => {
      const cells = line.split("\t");
      return Object.fromEntries(
        COLUMNS.map((name) => [name, cells[names.indexOf(name)] ?? ""]),
      ) as Row;
    });
});

/** A second run keeps the decisions and marks what is back by itself. */
const mergeRows = (previous: ReadonlyArray<Row>, found: ReadonlyArray<Row>): Array<Row> => {
  const rest = new Map(previous.map((row) => [idOf(row), row]));
  const current = found.map((row) => {
    const known = rest.get(idOf(row));
    rest.delete(idOf(row));
    if (known === undefined || known.decision === "") return row;
    const { decision, evidence, acceptance } = known;
    // More lines than at the time of the decision: somebody has to look again.
    return Number(row.lost) > Number(known.lost) ||
      row["came back"].length > known["came back"].length
      ? {
          ...row,
          evidence: `Decided for ${known.lost} lines: ${decision}. ${evidence}`,
          acceptance,
        }
      : { ...row, decision, evidence, acceptance };
  });
  return [...current, ...[...rest.values()].map((row) => ({ ...row, state: "back" }))];
};

const Budget = Schema.Struct({
  upstream: Schema.String,
  code: Schema.Number,
  tests: Schema.Number,
});
const BudgetJson = Schema.fromJsonString(Budget);
const decodeBudget = Schema.decodeEffect(BudgetJson);
const encodeBudget = Schema.encodeEffect(BudgetJson);

/** Lines the fork added to files that exist upstream. New files of its own cost nothing. */
export const measureDistance = Effect.fn("forkDistance.measure")(function* (
  root: string,
  upstream: string,
) {
  const lines = yield* gitLines(root, [
    "diff",
    "--numstat",
    "--no-renames",
    "--diff-filter=M",
    upstream,
    "--",
    ".",
    VENDORED,
  ]);
  const sizes = lines
    .map((line) => {
      const [added = "0", , file = ""] = line.split("\t");
      return { file, added: Number(added) || 0 };
    })
    .filter(({ file }) => !GENERATED.test(file) && !TRANSLATION.test(file) && file !== BUDGET_FILE);
  const sum = (tests: boolean) =>
    sizes
      .filter(({ file }) => TEST.test(file) === tests)
      .reduce((total, { added }) => total + added, 0);
  return { code: sum(false), tests: sum(true), sizes };
});

const command = Command.make(
  "fork-distance",
  {
    root: Flag.Directory("root", { mustExist: true }).pipe(
      Flag.withDescription("Checkout to work in. Default: this one."),
      Flag.optional,
    ),
    missing: Flag.String("missing").pipe(
      Flag.withDescription("Merge result to check: a commit, a tree or a folder."),
      Flag.optional,
    ),
    base: Flag.String("base").pipe(
      Flag.withDescription("Last common commit. Default: git's merge base of the two commits."),
      Flag.optional,
    ),
    fork: Flag.String("fork").pipe(
      Flag.withDescription("The fork commit that was merged."),
      Flag.optional,
    ),
    upstream: Flag.String("upstream").pipe(
      Flag.withDescription("The upstream commit that was merged."),
      Flag.optional,
    ),
    out: Flag.String("out").pipe(
      Flag.withDescription("TSV to write. Decisions already in it are kept."),
      Flag.optional,
    ),
    budget: Flag.Boolean("budget").pipe(
      Flag.withDescription("Fail when the fork has more lines in upstream files than allowed."),
      Flag.withDefault(false),
    ),
    write: Flag.Boolean("write").pipe(
      Flag.withDescription("With --budget: store the current size as the limit."),
      Flag.withDefault(false),
    ),
  },
  Effect.fn("forkDistance.command")(function* (options) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const root = Option.getOrElse(options.root, () => path.join(import.meta.dirname, ".."));
    const budgetFile = path.join(root, BUDGET_FILE);
    const limit = yield* fs.readFileString(budgetFile).pipe(Effect.flatMap(decodeBudget));

    if (options.budget) {
      const upstream = Option.getOrElse(options.upstream, () => limit.upstream);
      const size = yield* measureDistance(root, upstream);
      if (options.write) {
        const text = yield* encodeBudget({
          upstream: (yield* gitLines(root, ["rev-parse", `${upstream}^{commit}`]))[0]!,
          code: size.code,
          tests: size.tests,
        });
        yield* fs.writeFileString(
          budgetFile,
          text
            .replace(/,/g, ",\n  ")
            .replace("{", "{\n  ")
            .replace("}", "\n}\n")
            .replace(/":/g, '": '),
        );
      }
      yield* Console.log(
        `Fork lines in upstream files: ${size.code} in code (limit ${options.write ? size.code : limit.code}), ${size.tests} in tests (limit ${options.write ? size.tests : limit.tests}).`,
      );
      if (options.write) return;
      if (size.code > limit.code || size.tests > limit.tests) {
        for (const { file, added } of size.sizes
          .toSorted((a, b) => b.added - a.added)
          .slice(0, 15)) {
          yield* Console.log(`${String(added).padStart(6)}  ${file}`);
        }
        return yield* new DistanceError({
          message: `More fork code in upstream files than ${BUDGET_FILE} allows. Move it to a betterT3 folder and leave one call behind.`,
        });
      }
      if (size.code < limit.code || size.tests < limit.tests) {
        yield* Console.log(`Lower the limit with: node scripts/fork-distance.ts --budget --write`);
      }
      return;
    }

    if (
      Option.isNone(options.missing) ||
      Option.isNone(options.fork) ||
      Option.isNone(options.upstream)
    ) {
      return yield* new DistanceError({
        message:
          "Pass --budget, or --missing <result> with the two merged commits: --fork <commit> --upstream <commit>.",
      });
    }
    const fork = options.fork.value;
    const upstream = options.upstream.value;
    const losses = yield* findLosses({
      root,
      base: Option.isSome(options.base)
        ? options.base.value
        : (yield* gitLines(root, ["merge-base", fork, upstream]))[0]!,
      fork,
      upstream,
      result: options.missing.value,
    });
    const order: ReadonlyArray<Kind> = [
      "missing",
      "came back",
      "fork file missing",
      "fork file changed",
    ];
    const found = losses
      .toSorted(
        (a, b) =>
          order.indexOf(a.kind) - order.indexOf(b.kind) ||
          (a.file < b.file ? -1 : a.file > b.file ? 1 : 0),
      )
      .map(toRow);
    const out = Option.getOrUndefined(options.out);
    const rows = mergeRows(out === undefined ? [] : yield* readRows(out), found);
    const text = [COLUMNS, ...rows.map((row) => COLUMNS.map((name) => row[name]))]
      .map((cells) => cells.join("\t"))
      .join("\n");
    if (out === undefined) yield* Console.log(text);
    else yield* fs.writeFileString(out, `${text}\n`);
    for (const kind of order) {
      const some = rows.filter((row) => row.kind === kind && row.state === "open");
      const lines = some.reduce((total, row) => total + Number(row.lost), 0);
      const files = new Set(some.map(({ file }) => file)).size;
      yield* Console.error(`${kind}: ${some.length} places, ${lines} lines, ${files} files`);
    }
    const undecided = rows.filter((row) => row.state === "open" && row.decision === "").length;
    if (undecided > 0) {
      return yield* new DistanceError({ message: `${undecided} places have no decision yet.` });
    }
  }, Effect.scoped),
).pipe(
  Command.withDescription("Find fork code a merge dropped, or limit fork code in upstream files."),
  Command.withExamples([
    {
      command:
        "node scripts/fork-distance.ts --missing ../merge --upstream upstream/main --out decisions.tsv",
      description: "Every fork line the merge result no longer has",
    },
    {
      command: "node scripts/fork-distance.ts --budget",
      description: "Fail when upstream files hold more fork lines than allowed",
    },
  ]),
);

if (import.meta.main) {
  Command.run(command, { version: "0.0.0" }).pipe(
    Effect.provide(NodeServices.layer),
    NodeRuntime.runMain,
  );
}
