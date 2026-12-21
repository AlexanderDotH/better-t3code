import {
  PROJECT_KNOWLEDGE_FIND_DEFAULT_LIMIT,
  PROJECT_KNOWLEDGE_MAP_DEFAULT_DEPTH,
  PROJECT_KNOWLEDGE_MAP_MAX_ENTRIES,
  PROJECT_KNOWLEDGE_PLACE_MAX_PLACEMENTS,
  ProjectKnowledgeError,
  type ProjectEntryKind,
  type ProjectKnowledgeDeleteNoteInput,
  type ProjectKnowledgeDeleteNoteResult,
  type ProjectKnowledgeFindInput,
  type ProjectKnowledgeFindResult,
  type ProjectKnowledgeGraphInput,
  type ProjectKnowledgeGraphResult,
  type ProjectKnowledgeMapEntry,
  type ProjectKnowledgeMapInput,
  type ProjectKnowledgeMapResult,
  type ProjectKnowledgeNote,
  type ProjectKnowledgeNotesResult,
  type ProjectKnowledgePlaceInput,
  type ProjectKnowledgePlaceResult,
  type ProjectKnowledgeSaveNoteInput,
  type ProjectMemoryError,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import * as HostProcess from "@t3tools/shared/HostProcess";

import { parseProjectMemoryDocument } from "../projectMemory/ProjectMemoryDocument.ts";
import * as ProjectMemoryStore from "../projectMemory/ProjectMemoryStore.ts";
import * as WorkspaceEntries from "../workspace/WorkspaceEntries.ts";
import {
  WorkspaceSearchIndex,
  WorkspaceSearchIndexMap,
  isWorkspaceSearchIndexCreateFailed,
  workspaceSearchIndexKey,
} from "../workspace/WorkspaceSearchIndex.ts";
import {
  instructionFileCandidates,
  placementFor,
  placementScore,
  rankDirectories,
} from "./ProjectKnowledgePlacement.ts";
import {
  type ContentLine,
  type RankingQuery,
  contentTerms,
  declarationPattern,
  mentionPattern,
  fileKind,
  isHiddenPath,
  noteMatchesTerms,
  parseQuery,
  pathCovers,
  rankFiles,
  strongestAreas,
  termMatch,
  toKnowledgeFile,
  wordsOf,
} from "./ProjectKnowledgeRanking.ts";
import {
  GRAPH_FILE_LIMIT,
  graphPath,
  localImports,
  noteKeywords,
  overviewFiles,
  projectGraph,
  type GraphSource,
} from "./ProjectKnowledgeGraph.ts";
import { redactSecrets } from "./source/SecretRedaction.ts";
import { isManifestPath, manifestPackageName } from "./source/ManifestAnalysis.ts";

/** A resolved question target. Callers (ws.ts, the MCP handler) build it; the service trusts it. */
export interface ProjectKnowledgeWorkspace {
  /** The checkout to search: the thread's worktree, or the project's root. Absolute. */
  readonly workspaceRoot: string;
  /** Where notes live: project memory of the project's canonical root, with the caller's actor. */
  readonly memory: ProjectMemoryStore.ProjectMemoryScope;
}

type Unscoped<A> = Omit<A, "scope">;

export class ProjectKnowledge extends Context.Service<
  ProjectKnowledge,
  {
    readonly find: (
      workspace: ProjectKnowledgeWorkspace,
      input: Unscoped<ProjectKnowledgeFindInput>,
    ) => Effect.Effect<ProjectKnowledgeFindResult, ProjectKnowledgeError>;
    readonly graph: (
      workspace: ProjectKnowledgeWorkspace,
      input: Unscoped<ProjectKnowledgeGraphInput>,
    ) => Effect.Effect<ProjectKnowledgeGraphResult, ProjectKnowledgeError>;
    readonly place: (
      workspace: ProjectKnowledgeWorkspace,
      input: Unscoped<ProjectKnowledgePlaceInput>,
    ) => Effect.Effect<ProjectKnowledgePlaceResult, ProjectKnowledgeError>;
    readonly map: (
      workspace: ProjectKnowledgeWorkspace,
      input: Unscoped<ProjectKnowledgeMapInput>,
    ) => Effect.Effect<ProjectKnowledgeMapResult, ProjectKnowledgeError>;
    readonly notes: (
      workspace: ProjectKnowledgeWorkspace,
    ) => Effect.Effect<ProjectKnowledgeNotesResult, ProjectKnowledgeError>;
    /** Saves a `code-map` project memory entry; `write_forbidden` when memory refuses the write. */
    readonly saveNote: (
      workspace: ProjectKnowledgeWorkspace,
      input: Unscoped<ProjectKnowledgeSaveNoteInput>,
    ) => Effect.Effect<ProjectKnowledgeNote, ProjectKnowledgeError>;
    readonly deleteNote: (
      workspace: ProjectKnowledgeWorkspace,
      input: Unscoped<ProjectKnowledgeDeleteNoteInput>,
    ) => Effect.Effect<ProjectKnowledgeDeleteNoteResult, ProjectKnowledgeError>;
  }
>()("t3/projectKnowledge/ProjectKnowledge") {}

const FILE_SEARCH_LIMIT = 120;
const DIRECTORY_SEARCH_LIMIT = 40;
const MATCHED_DIRECTORIES = 8;
const DIRECTORY_FILES_LIMIT = 300;
const NOTE_DIRECTORY_FILES_LIMIT = 200;
const CONTENT_LINES_LIMIT = 300;
const DECLARATION_LINES_LIMIT = 150;
const PLACEMENT_FILES_LIMIT = 2_000;
const PLACEMENT_SHORTLIST = 6;
// The search index pages at this size; a directory with more files reports its count as truncated.
const SUBTREE_FILES_LIMIT = 24_000;
const SEARCH_CONCURRENCY = 6;
const VENDORED_DIRECTORIES = [".repos", "vendor", "third_party"];

const failure = (reason: ProjectKnowledgeError["reason"], detail?: string) =>
  new ProjectKnowledgeError({ reason, ...(detail === undefined ? {} : { detail }) });

function memoryFailure(error: ProjectMemoryError): ProjectKnowledgeError {
  switch (error.reason) {
    case "write_forbidden":
      return failure("write_forbidden", "Project memory does not allow this write.");
    case "workspace_unavailable":
      return failure("workspace_unavailable", "The project folder is unavailable.");
    default:
      return failure("search_failed", "Project memory could not be read or written.");
  }
}

/** Relative, forward slashes, no `..`, no trailing slash; `invalid_path` otherwise. */
function normalizeRelativePath(input: string): Effect.Effect<string, ProjectKnowledgeError> {
  const normalized = input
    .trim()
    .replaceAll("\\", "/")
    .replace(/^(?:\.\/)+/u, "")
    .replace(/\/+$/u, "")
    .replace(/\/{2,}/gu, "/");
  const segments = normalized.split("/");
  if (
    normalized.length === 0 ||
    normalized.startsWith("/") ||
    /^[A-Za-z]:/u.test(normalized) ||
    /\p{Cc}/u.test(normalized) ||
    segments.some((segment) => segment === ".." || segment === ".")
  ) {
    return Effect.fail(failure("invalid_path", `Not a workspace-relative path: ${input}`));
  }
  return Effect.succeed(normalized);
}

const normalizeOptionalPath = (input: string | undefined) =>
  input === undefined || input.trim() === "" || input.trim() === "."
    ? Effect.succeed("")
    : normalizeRelativePath(input);

function parentOf(path: string): string {
  const index = path.lastIndexOf("/");
  return index < 0 ? "" : path.slice(0, index);
}

/** Dot folders and files hold tooling, so they sort after the places project code lives in. */
function toolingLast(left: string, right: string): number {
  const dotted = (value: string) => Number(value.split("/").some((part) => part.startsWith(".")));
  return dotted(left) - dotted(right);
}

const byPath = (left: string, right: string) =>
  toolingLast(left, right) || left.localeCompare(right);

function underPrefix(prefix: string, path: string): boolean {
  return prefix === "" || path.startsWith(`${prefix}/`);
}

export const make = Effect.gen(function* () {
  const indexes = yield* WorkspaceSearchIndexMap;
  const entries = yield* WorkspaceEntries.WorkspaceEntries;
  const memory = yield* ProjectMemoryStore.ProjectMemoryStore;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const home = path.resolve(yield* HostProcess.HomeDirectory);

  const resolveRoot = Effect.fn("ProjectKnowledge.resolveRoot")(function* (
    workspace: ProjectKnowledgeWorkspace,
  ) {
    const root = path.resolve(workspace.workspaceRoot);
    const stat = yield* fileSystem
      .stat(root)
      .pipe(
        Effect.mapError(() => failure("workspace_unavailable", "The workspace folder is missing.")),
      );
    if (stat.type !== "Directory") {
      return yield* failure("workspace_unavailable", "The workspace is not a folder.");
    }
    return root;
  });

  const withIndex = <A, E>(
    root: string,
    variant: "paths" | "content",
    use: (index: WorkspaceSearchIndex["Service"]) => Effect.Effect<A, E>,
  ): Effect.Effect<A, ProjectKnowledgeError> =>
    // Without this, the refresh after every turn drops an index only project knowledge reads.
    Effect.andThen(
      entries.markSearched(root, variant),
      WorkspaceSearchIndex.use(use).pipe(
        Effect.provide(indexes.get(workspaceSearchIndexKey(root, variant))),
      ),
    ).pipe(
      Effect.catch((error) =>
        // The search index refuses these roots on purpose: indexing one reads nearly every file below it.
        isWorkspaceSearchIndexCreateFailed(error) && (root === home || path.dirname(root) === root)
          ? Effect.fail(
              failure(
                "workspace_too_broad",
                "Project knowledge cannot search a home folder or the root of a drive.",
              ),
            )
          : Effect.logWarning("Project knowledge could not search the workspace", {
              cwd: root,
              variant,
              cause: error,
            }).pipe(
              Effect.andThen(
                Effect.fail(failure("search_failed", "Searching the workspace failed.")),
              ),
            ),
      ),
    );

  const searchPaths = (root: string, query: string, limit: number, kind: ProjectEntryKind) =>
    withIndex(root, "paths", (index) => index.search(query, limit, kind));

  /** Every file below `directory`, up to `limit`. */
  const filesBelow = Effect.fn("ProjectKnowledge.filesBelow")(function* (
    root: string,
    directory: string,
    limit: number,
  ) {
    // A glob matches exactly; names the search would read as query syntax fall back to a path query.
    const query = /[\s[\]{}*?!]/u.test(directory) ? `${directory}/` : `${directory}/**`;
    const result = yield* searchPaths(root, query, limit, "file");
    const files = result.entries
      .map((entry) => entry.path)
      .filter((candidate) => underPrefix(directory, candidate));
    return { files, truncated: result.truncated };
  });

  const fileExists = (root: string, relativePath: string) =>
    fileSystem.exists(path.join(root, relativePath)).pipe(Effect.orElseSucceed(() => false));

  const readNotes = Effect.fn("ProjectKnowledge.readNotes")(function* (
    workspace: ProjectKnowledgeWorkspace,
    root: string,
  ) {
    const view = yield* memory
      .view(workspace.memory, { projectId: workspace.memory.projectId })
      .pipe(Effect.mapError(memoryFailure));
    const active = view.status === "active";
    const entries = active
      ? parseProjectMemoryDocument(view.rawMarkdown).filter((entry) => entry.section === "code-map")
      : [];
    const notes = yield* Effect.forEach(
      entries,
      Effect.fn(function* (entry) {
        const paths = entry.paths ?? [];
        const missing = yield* Effect.filter(paths, (notePath) =>
          Effect.map(fileExists(root, notePath), (exists) => !exists),
        );
        return { key: entry.key, text: entry.content, paths, missingPaths: missing };
      }),
      { concurrency: SEARCH_CONCURRENCY },
    );
    return {
      notes,
      writable: active && view.settings.allowAgentWrites && workspace.memory.actor === "root",
    };
  });

  /** Notes make results better but never decide whether a search works. */
  const notesForSearch = (workspace: ProjectKnowledgeWorkspace, root: string) =>
    readNotes(workspace, root).pipe(
      Effect.map((result) => result.notes),
      Effect.orElseSucceed((): ReadonlyArray<ProjectKnowledgeNote> => []),
    );

  const collect = Effect.fn("ProjectKnowledge.collect")(function* (
    root: string,
    query: RankingQuery,
    notes: ReadonlyArray<ProjectKnowledgeNote>,
    within: string,
  ) {
    const fileQueries = new Set<string>();
    const directoryQueries = new Set<string>();
    for (const term of query.terms) {
      fileQueries.add(term.word);
      directoryQueries.add(term.word);
      if (term.stem !== term.word) directoryQueries.add(term.stem);
      // A long word often lives in a folder named by its abbreviation, such as `auth/`.
      if (term.word.length >= 7) directoryQueries.add(term.word.slice(0, 4));
    }
    if (query.terms.length > 1) fileQueries.add(query.terms.map((term) => term.word).join(" "));

    const [fileResults, directoryResults] = yield* Effect.all(
      [
        Effect.forEach(fileQueries, (text) => searchPaths(root, text, FILE_SEARCH_LIMIT, "file"), {
          concurrency: SEARCH_CONCURRENCY,
        }),
        Effect.forEach(
          directoryQueries,
          (text) => searchPaths(root, text, DIRECTORY_SEARCH_LIMIT, "directory"),
          { concurrency: SEARCH_CONCURRENCY },
        ),
      ],
      { concurrency: 2 },
    );
    const candidates = new Set<string>();
    for (const result of fileResults)
      for (const entry of result.entries) candidates.add(entry.path);

    const directories = new Map<string, number>();
    for (const result of directoryResults) {
      for (const entry of result.entries) {
        if (isHiddenPath(entry.path) || !underPrefix(within, entry.path)) continue;
        const kind = fileKind(`${entry.path}/x.ts`);
        if (kind !== undefined && kind !== "docs" && !query.named.has(kind)) continue;
        const words = wordsOf(entry.path.slice(entry.path.lastIndexOf("/") + 1));
        const score = query.terms.reduce(
          (total, term) => total + Math.max(0, ...words.map((word) => termMatch(term, word))),
          0,
        );
        if (score > 0) directories.set(entry.path, score);
      }
    }
    const matchedDirectories = [...directories.entries()]
      .sort(
        ([leftPath, left], [rightPath, right]) =>
          right - left || leftPath.split("/").length - rightPath.split("/").length,
      )
      .slice(0, MATCHED_DIRECTORIES)
      .map(([directory]) => directory);

    const directNotes = notes.filter((note) => noteMatchesTerms(note, query));
    const notePaths = directNotes.flatMap((note) => note.paths).slice(0, MATCHED_DIRECTORIES);

    const contentIndexes = contentTerms(query);
    // Vendored trees would use up the bounded content searches; the index excludes them itself.
    const vendored = yield* Effect.filter(VENDORED_DIRECTORIES, (name) =>
      query.named.has("vendored") ? Effect.succeed(false) : fileExists(root, name),
    );
    const exclusions = vendored.map((name) => ` !${name}/`).join("");
    const [directoryFiles, noteFiles, contentResults] = yield* Effect.all(
      [
        Effect.forEach(
          matchedDirectories,
          (directory) => filesBelow(root, directory, DIRECTORY_FILES_LIMIT),
          { concurrency: SEARCH_CONCURRENCY },
        ),
        Effect.forEach(
          notePaths,
          (notePath) =>
            Effect.flatMap(fileExists(root, notePath), (exists) =>
              exists
                ? Effect.map(filesBelow(root, notePath, NOTE_DIRECTORY_FILES_LIMIT), (result) =>
                    result.files.length > 0 ? result.files : [notePath],
                  )
                : Effect.succeed([]),
            ),
          { concurrency: SEARCH_CONCURRENCY },
        ),
        Effect.forEach(
          contentIndexes.flatMap((term) => [
            { term, declaration: false },
            { term, declaration: true },
          ]),
          ({ term, declaration }) => {
            const queryTerm = query.terms[term]!;
            return withIndex(root, "content", (index) =>
              index.searchContents({
                query: `${declaration ? declarationPattern(queryTerm) : mentionPattern(queryTerm)}${exclusions}`,
                limit: declaration ? DECLARATION_LINES_LIMIT : CONTENT_LINES_LIMIT,
                caseSensitive: true,
                wholeWord: false,
                useRegex: true,
              }),
            ).pipe(Effect.map((result) => ({ term, declaration, result })));
          },
          { concurrency: SEARCH_CONCURRENCY },
        ),
      ],
      { concurrency: 3 },
    );
    for (const result of directoryFiles) for (const file of result.files) candidates.add(file);
    for (const files of noteFiles) for (const file of files) candidates.add(file);

    const lines: ContentLine[] = [];
    let truncated = false;
    for (const { term, declaration, result } of contentResults) {
      truncated ||= result.truncated;
      for (const match of result.matches) {
        if (!underPrefix(within, match.path)) continue;
        lines.push({
          path: match.path,
          line: match.lineNumber,
          text: match.lineContent,
          term,
          declaration,
        });
      }
    }
    const ranked = rankFiles({
      query,
      candidates: [...candidates].filter((candidate) => underPrefix(within, candidate)),
      lines,
      notes,
      ...(within === "" ? {} : { within }),
    });
    return { ranked, directories: directories.keys(), truncated };
  });

  const find: ProjectKnowledge["Service"]["find"] = Effect.fn("ProjectKnowledge.find")(
    function* (workspace, input) {
      const root = yield* resolveRoot(workspace);
      const within = yield* normalizeOptionalPath(input.path);
      const query = parseQuery(input.query);
      if (query.terms.length === 0) return { files: [], areas: [], notes: [], truncated: false };
      const notes = yield* notesForSearch(workspace, root);
      const { ranked, truncated } = yield* collect(root, query, notes, within);
      const limit = input.limit ?? PROJECT_KNOWLEDGE_FIND_DEFAULT_LIMIT;
      return {
        files: ranked.files.slice(0, limit).map((file) => {
          const keywords = [...noteKeywords(file.path, notes).keys()].slice(0, 8);
          return { ...toKnowledgeFile(file), ...(keywords.length ? { keywords } : {}) };
        }),
        areas: strongestAreas(ranked.files),
        notes: ranked.notes,
        truncated,
      };
    },
  );

  const graph: ProjectKnowledge["Service"]["graph"] = Effect.fn("ProjectKnowledge.graph")(
    function* (workspace, input) {
      const root = yield* resolveRoot(workspace);
      const within = yield* normalizeOptionalPath(input.path);
      const focus = input.file === undefined ? undefined : yield* normalizeRelativePath(input.file);
      const query = parseQuery(input.query ?? "");
      const notes = yield* notesForSearch(workspace, root);
      const listing = yield* searchPaths(
        root,
        within ? within + "/" : "",
        SUBTREE_FILES_LIMIT,
        "file",
      );
      const eligible = (file: string) => underPrefix(within, file) && graphPath(file);
      const inventory = new Set(listing.entries.map((entry) => entry.path).filter(eligible));
      const mapped =
        input.query && !focus && query.terms.length
          ? rankFiles({
              query,
              candidates: [...inventory].filter((file) => {
                const lower = file.toLowerCase();
                return query.terms.some(
                  (term) =>
                    lower.includes(term.stem) ||
                    (term.word.length >= 7 && lower.includes(term.word.slice(0, 4))),
                );
              }),
              lines: [],
              notes,
            }).files
          : [];
      // A cold content index can take seconds on large worktrees. Only ask it to fill gaps.
      const covered =
        mapped.length >= GRAPH_FILE_LIMIT &&
        query.terms.every((term) =>
          mapped
            .slice(0, GRAPH_FILE_LIMIT)
            .some((f) => wordsOf(f.path).some((word) => termMatch(term, word) > 0)),
        );
      const matches =
        !focus &&
        input.query &&
        query.terms.length &&
        (!covered || notes.some((note) => noteMatchesTerms(note, query)))
          ? yield* collect(root, query, notes, within)
          : null;
      const ranked = matches?.ranked.files ?? mapped;
      // An exact hit beyond the first page still has to be in the index. Notes alone never grant a read.
      const candidates = focus
        ? [focus]
        : ranked.slice(0, GRAPH_FILE_LIMIT).map((file) => file.path);
      yield* Effect.forEach(
        candidates.filter((file) => eligible(file) && !inventory.has(file)),
        (file) =>
          searchPaths(root, file, 32, "file").pipe(
            Effect.map((result) => {
              if (result.entries.some((entry) => entry.path === file)) inventory.add(file);
            }),
          ),
        { concurrency: SEARCH_CONCURRENCY },
      );
      if (focus && !inventory.has(focus)) return yield* failure("invalid_path");
      const paths = focus
        ? [focus]
        : input.query
          ? ranked
              .map((f) => f.path)
              .filter((file) => inventory.has(file))
              .slice(0, GRAPH_FILE_LIMIT)
          : overviewFiles([...inventory], notes);
      let partial =
        listing.truncated ||
        (matches?.truncated ?? false) ||
        (!focus && (input.query ? ranked.length : inventory.size) > paths.length);
      const canonical = yield* fileSystem
        .realPath(root)
        .pipe(Effect.mapError(() => failure("workspace_unavailable")));
      const read = Effect.fn("ProjectKnowledge.readGraphSource")(function* (file: string) {
        const absolute = path.join(canonical, file);
        const snapshot = yield* Effect.gen(function* () {
          if ((yield* fileSystem.realPath(absolute)) !== absolute) return null;
          const stat = yield* fileSystem.stat(absolute);
          if (stat.type !== "File") return null;
          if (Number(stat.size) > 196608) return { content: "", partial: true };
          const content = yield* fileSystem.readFileString(absolute);
          return { content: redactSecrets(content), partial: false };
        }).pipe(Effect.orElseSucceed(() => null));
        if (!snapshot || snapshot.partial) partial = true;
        if (!snapshot) return null;
        return {
          path: file,
          content: snapshot.content,
          lines: ranked.find((match) => match.path === file)?.lines ?? [],
        } satisfies GraphSource;
      });
      const load = (files: readonly string[]) =>
        Effect.forEach(files, read, { concurrency: SEARCH_CONCURRENCY }).pipe(
          Effect.map((items) => items.filter((item) => item !== null)),
        );
      const sources = yield* load(paths);
      if (focus && !sources.length) return yield* failure("invalid_path");
      const linked = new Set<string>();
      const selected = new Set(paths);
      for (const source of sources) {
        for (const target of localImports(source, inventory).keys())
          if (!selected.has(target)) linked.add(target);
      }
      if (focus) {
        const name = focus
          .split("/")
          .at(-1)!
          .replace(/\.[^.]+$/u, "");
        if (name.length >= 2) {
          const hits = yield* withIndex(root, "content", (index) =>
            index.searchContents({
              query: name,
              limit: CONTENT_LINES_LIMIT,
              caseSensitive: true,
              wholeWord: false,
              useRegex: false,
            }),
          );
          partial ||= hits.truncated;
          for (const match of hits.matches) {
            if (
              inventory.has(match.path) &&
              localImports(
                { path: match.path, content: match.lineContent, lines: [] },
                inventory,
              ).has(focus)
            )
              linked.add(match.path);
          }
        }
      }
      const remaining = GRAPH_FILE_LIMIT - sources.length;
      partial ||= linked.size > remaining;
      if (remaining > 0 && linked.size)
        sources.push(...(yield* load([...linked].slice(0, remaining))));
      return projectGraph({
        sources,
        notes: within || focus ? notes.filter((note) => note.paths.length > 0) : notes,
        query: input.query ?? "",
        truncated: partial,
      });
    },
  );

  const place: ProjectKnowledge["Service"]["place"] = Effect.fn("ProjectKnowledge.place")(
    function* (workspace, input) {
      const root = yield* resolveRoot(workspace);
      const query = parseQuery(input.description);
      if (query.terms.length === 0) return { placements: [], truncated: false };
      const notes = yield* notesForSearch(workspace, root);
      const { ranked, directories, truncated } = yield* collect(root, query, notes, "");
      const shortlist = yield* Effect.forEach(
        rankDirectories({ query, files: ranked.files, directories }).slice(0, PLACEMENT_SHORTLIST),
        (candidate) =>
          Effect.map(filesBelow(root, candidate.directory, PLACEMENT_FILES_LIMIT), (below) => ({
            candidate,
            files: below.files,
            score: placementScore(query, candidate, below.files),
          })),
        { concurrency: SEARCH_CONCURRENCY },
      );
      const chosen = shortlist
        .toSorted((left, right) => right.score - left.score)
        .slice(0, PROJECT_KNOWLEDGE_PLACE_MAX_PLACEMENTS);
      const placements = yield* Effect.forEach(
        chosen,
        Effect.fn(function* ({ candidate, files }) {
          const rules = yield* Effect.filter(
            instructionFileCandidates(candidate.directory),
            (rule) => fileExists(root, rule),
          );
          return placementFor({
            candidate,
            filesBelow: files,
            rankedFiles: ranked.files,
            rules,
            notes,
          });
        }),
        { concurrency: PROJECT_KNOWLEDGE_PLACE_MAX_PLACEMENTS },
      );
      return { placements, truncated };
    },
  );

  /** Files directly in the workspace root, which no path query lists completely. */
  const rootFiles = Effect.fn("ProjectKnowledge.rootFiles")(function* (root: string) {
    const names = yield* fileSystem
      .readDirectory(root)
      .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
    const files = yield* Effect.filter(
      names.filter((name) => !isHiddenPath(name)),
      (name) =>
        Effect.gen(function* () {
          const stat = yield* fileSystem
            .stat(path.join(root, name))
            .pipe(Effect.orElseSucceed(() => undefined));
          if (stat?.type !== "File") return false;
          // Only files the search index lists, so ignored files stay out.
          const found = yield* searchPaths(root, name, 10, "file").pipe(
            Effect.orElseSucceed(() => ({ entries: [], truncated: false })),
          );
          return found.entries.some((entry) => entry.path === name);
        }),
      { concurrency: SEARCH_CONCURRENCY },
    );
    return files.toSorted(byPath);
  });

  const map: ProjectKnowledge["Service"]["map"] = Effect.fn("ProjectKnowledge.map")(
    function* (workspace, input) {
      const root = yield* resolveRoot(workspace);
      const base = yield* normalizeOptionalPath(input.path);
      const depth = input.depth ?? PROJECT_KNOWLEDGE_MAP_DEFAULT_DEPTH;
      const baseDepth = base === "" ? 0 : base.split("/").length;
      const directorySearch = yield* searchPaths(
        root,
        base === "" ? "" : `${base}/`,
        SUBTREE_FILES_LIMIT,
        "directory",
      );
      const directories = directorySearch.entries
        .map((entry) => entry.path)
        .filter((directory) => underPrefix(base, directory) && !isHiddenPath(directory))
        .filter((directory) => {
          const relativeDepth = directory.split("/").length - baseDepth;
          return relativeDepth >= 1 && relativeDepth <= depth;
        });
      if (base !== "" && directories.length === 0 && !(yield* fileExists(root, base))) {
        return yield* failure("invalid_path", `No such folder: ${base}`);
      }

      let truncated = directorySearch.truncated;
      let files: ReadonlyArray<string>;
      let directFiles: ReadonlyArray<string>;
      if (base === "") {
        const children = directories.filter((directory) => !directory.includes("/"));
        const results = yield* Effect.forEach(
          children,
          (child) => filesBelow(root, child, SUBTREE_FILES_LIMIT),
          { concurrency: SEARCH_CONCURRENCY },
        );
        truncated ||= results.some((result) => result.truncated);
        files = results.flatMap((result) => result.files);
        directFiles = yield* rootFiles(root);
      } else {
        const result = yield* filesBelow(root, base, SUBTREE_FILES_LIMIT);
        truncated ||= result.truncated;
        files = result.files;
        directFiles = files.filter((file) => parentOf(file) === base);
      }

      const stats = new Map<string, { files: number; extensions: Map<string, number> }>(
        directories.map((directory) => [directory, { files: 0, extensions: new Map() }]),
      );
      for (const file of files) {
        if (isHiddenPath(file)) continue;
        const name = file.slice(file.lastIndexOf("/") + 1);
        const extension = name.includes(".") ? name.slice(name.lastIndexOf(".") + 1) : "";
        let directory = parentOf(file);
        while (directory !== "" && directory !== base) {
          const entry = stats.get(directory);
          if (entry) {
            entry.files += 1;
            if (extension !== "") {
              entry.extensions.set(extension, (entry.extensions.get(extension) ?? 0) + 1);
            }
          }
          directory = parentOf(directory);
        }
      }

      const notes = yield* notesForSearch(workspace, root);
      const fileSet = new Set(files);
      // Folders the index lists without any file below them hold only ignored or linked content.
      const populated = directories.filter((directory) => (stats.get(directory)?.files ?? 0) > 0);
      const selected = populated
        .toSorted(
          (left, right) =>
            toolingLast(left, right) ||
            left.split("/").length - right.split("/").length ||
            left.localeCompare(right),
        )
        .slice(0, PROJECT_KNOWLEDGE_MAP_MAX_ENTRIES)
        .toSorted(byPath);
      truncated ||= selected.length < populated.length;

      const entries = yield* Effect.forEach(
        selected,
        Effect.fn(function* (directory) {
          const entry = stats.get(directory)!;
          const manifest = ["package.json", "Cargo.toml", "go.mod", "pyproject.toml"]
            .map((name) => `${directory}/${name}`)
            .find((candidate) => fileSet.has(candidate) && isManifestPath(candidate));
          const packageName =
            manifest === undefined
              ? undefined
              : yield* fileSystem.readFileString(path.join(root, manifest)).pipe(
                  Effect.map((content) => manifestPackageName({ path: manifest, content })),
                  Effect.orElseSucceed(() => undefined),
                );
          const result: ProjectKnowledgeMapEntry = {
            path: directory,
            depth: directory.split("/").length - baseDepth,
            files: entry.files,
            extensions: [...entry.extensions.entries()]
              .sort(
                ([leftName, left], [rightName, right]) =>
                  right - left || leftName.localeCompare(rightName),
              )
              .slice(0, 3)
              .map(([extension]) => extension),
            ...(packageName === undefined ? {} : { packageName }),
            noteKeys: notes
              .filter((note) => note.paths.some((notePath) => pathCovers(directory, notePath)))
              .map((note) => note.key),
          };
          return result;
        }),
        { concurrency: SEARCH_CONCURRENCY },
      );
      const visibleFiles = directFiles.filter((file) => !isHiddenPath(file));
      truncated ||= visibleFiles.length > PROJECT_KNOWLEDGE_MAP_MAX_ENTRIES;
      return {
        root: base,
        entries,
        files: visibleFiles.slice(0, PROJECT_KNOWLEDGE_MAP_MAX_ENTRIES),
        truncated,
      };
    },
  );

  const notesMethod: ProjectKnowledge["Service"]["notes"] = Effect.fn("ProjectKnowledge.notes")(
    function* (workspace) {
      const root = yield* resolveRoot(workspace);
      return yield* readNotes(workspace, root);
    },
  );

  const saveNote: ProjectKnowledge["Service"]["saveNote"] = Effect.fn("ProjectKnowledge.saveNote")(
    function* (workspace, input) {
      const root = yield* resolveRoot(workspace);
      const paths = [
        ...new Set(
          yield* Effect.forEach(input.paths, (notePath) => normalizeRelativePath(notePath)),
        ),
      ];
      const saved = yield* memory
        .save(workspace.memory, {
          projectId: workspace.memory.projectId,
          section: "code-map",
          key: input.key,
          content: input.text,
          verified: true,
          sourceThreadId: workspace.memory.threadId,
          ...(paths.length === 0 ? {} : { paths }),
        })
        .pipe(Effect.mapError(memoryFailure));
      if (!saved.applied || saved.entry === null) {
        return yield* failure("write_forbidden", "Project memory is off for this project.");
      }
      const missingPaths = yield* Effect.filter(paths, (notePath) =>
        Effect.map(fileExists(root, notePath), (exists) => !exists),
      );
      return { key: saved.entry.key, text: saved.entry.content, paths, missingPaths };
    },
  );

  const deleteNote: ProjectKnowledge["Service"]["deleteNote"] = Effect.fn(
    "ProjectKnowledge.deleteNote",
  )(function* (workspace, input) {
    const root = yield* resolveRoot(workspace);
    const { notes } = yield* readNotes(workspace, root);
    // Only `code-map` entries are notes; other project memory keeps its own editor.
    if (!notes.some((note) => note.key === input.key)) return { deleted: false };
    const result = yield* memory
      .delete(workspace.memory, { projectId: workspace.memory.projectId, key: input.key })
      .pipe(Effect.mapError(memoryFailure));
    if (!result.applied) {
      return yield* failure("write_forbidden", "Project memory is off for this project.");
    }
    return { deleted: result.deleted };
  });

  return ProjectKnowledge.of({
    find,
    graph,
    place,
    map,
    notes: notesMethod,
    saveNote,
    deleteNote,
  });
});

export const layer = Layer.effect(ProjectKnowledge, make);
