import { assert, it } from "@effect/vitest";
import { ProjectId, type OrchestrationProjectShell, type ProjectEntry } from "@t3tools/contracts";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as TestClock from "effect/testing/TestClock";

import { ProjectStoreV2 } from "../orchestration-v2/ProjectStore.ts";
import { runBetterT3Migrations } from "../persistence/forkMigrations.ts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as WorkspaceEntries from "../workspace/WorkspaceEntries.ts";
import * as WorkspaceFileSystem from "../workspace/WorkspaceFileSystem.ts";
import * as WorkspacePaths from "../workspace/WorkspacePaths.ts";
import * as ProjectSpeechProfileStore from "./ProjectSpeechProfileStore.ts";
import * as ProjectSpeechProfiles from "./ProjectSpeechProfiles.ts";
import * as ProjectSpeechWorkspaceScanner from "./ProjectSpeechWorkspaceScanner.ts";
import { ProjectSpeechVocabulary } from "./ProjectSpeechVocabulary.ts";

const projectId = ProjectId.make("project-speech");
const project: OrchestrationProjectShell = {
  id: projectId,
  title: "T3 Speech",
  workspaceRoot: "/workspace/t3-speech",
  repositoryIdentity: {
    canonicalKey: "github.com/acme/t3-speech",
    locator: {
      source: "git-remote",
      remoteName: "origin",
      remoteUrl: "git@github.com:acme/t3-speech.git",
    },
    displayName: "acme/t3-speech",
    owner: "acme",
    name: "t3-speech",
  },
  defaultModelSelection: null,
  checkpointsEnabled: true,
  scripts: [],
  createdAt: "2026-07-20T10:00:00.000Z",
  updatedAt: "2026-07-20T10:00:00.000Z",
};

function projectionLayer(
  resolveProject: (projectId: ProjectId) => Option.Option<OrchestrationProjectShell>,
) {
  return Layer.mock(ProjectStoreV2, {
    getShell: (requestedProjectId) => Effect.succeed(resolveProject(requestedProjectId)),
  });
}

function workspaceLayer(options: {
  readonly list: WorkspaceEntries.WorkspaceEntries["Service"]["list"];
  readonly readFile: WorkspaceFileSystem.WorkspaceFileSystem["Service"]["readFile"];
  readonly scan?: ProjectSpeechWorkspaceScanner.ProjectSpeechWorkspaceScanner["Service"]["scan"];
}) {
  return Layer.mergeAll(
    Layer.succeed(
      WorkspaceEntries.WorkspaceEntries,
      WorkspaceEntries.WorkspaceEntries.of({
        browse: () => Effect.die("unused"),
        list: options.list,
        refresh: () => Effect.void,
        invalidate: () => Effect.void,
        markSearched: () => Effect.void,
        search: () => Effect.die("unused"),
        searchContents: () => Effect.die("unused"),
        listIgnoredFiles: () => Effect.die("unused"),
      }),
    ),
    Layer.succeed(
      WorkspaceFileSystem.WorkspaceFileSystem,
      WorkspaceFileSystem.WorkspaceFileSystem.of({
        readFile: options.readFile,
        getMetadata: () => Effect.die("unused"),
        writeFile: () => Effect.die("unused"),
        editFiles: () => Effect.die("unused"),
      }),
    ),
    Layer.succeed(
      ProjectSpeechWorkspaceScanner.ProjectSpeechWorkspaceScanner,
      ProjectSpeechWorkspaceScanner.ProjectSpeechWorkspaceScanner.of({
        scan:
          options.scan ??
          ((workspaceRoot) =>
            options.list({ cwd: workspaceRoot }).pipe(
              Effect.mapError(
                (cause) =>
                  new ProjectSpeechWorkspaceScanner.ProjectSpeechWorkspaceScanError({
                    workspaceRoot,
                    relativePath: "",
                    cause,
                  }),
              ),
              Effect.map(({ entries, truncated }) => ({
                entries,
                truncated,
              })),
            )),
      }),
    ),
  );
}

function serviceLayer(options: {
  readonly project?: Option.Option<OrchestrationProjectShell>;
  readonly resolveProject?: (projectId: ProjectId) => Option.Option<OrchestrationProjectShell>;
  readonly list: WorkspaceEntries.WorkspaceEntries["Service"]["list"];
  readonly readFile: WorkspaceFileSystem.WorkspaceFileSystem["Service"]["readFile"];
  readonly scan?: ProjectSpeechWorkspaceScanner.ProjectSpeechWorkspaceScanner["Service"]["scan"];
  readonly vocabulary?: ProjectSpeechVocabulary["Service"];
}) {
  const migratedSqlite = Layer.effectDiscard(runBetterT3Migrations()).pipe(
    Layer.provideMerge(NodeSqliteClient.layer({ filename: ":memory:" })),
  );
  const storeLayer = ProjectSpeechProfileStore.layer.pipe(Layer.provideMerge(migratedSqlite));
  const dependencies = Layer.mergeAll(
    storeLayer,
    projectionLayer(options.resolveProject ?? (() => options.project ?? Option.some(project))),
    workspaceLayer(options),
    ...(options.vocabulary === undefined
      ? []
      : [Layer.succeed(ProjectSpeechVocabulary, options.vocabulary)]),
  );
  return ProjectSpeechProfiles.layer.pipe(Layer.provideMerge(dependencies));
}

function successfulReadFile(
  contentsByPath: Readonly<Record<string, string>>,
): WorkspaceFileSystem.WorkspaceFileSystem["Service"]["readFile"] {
  return ({ relativePath }) => {
    const contents = contentsByPath[relativePath] ?? `export const ${relativePath.length} = true;`;
    return Effect.succeed({
      relativePath,
      contents,
      byteLength: contents.length,
      truncated: false,
    });
  };
}

it.effect("returns a typed error when the project does not exist", () =>
  Effect.gen(function* () {
    const profiles = yield* ProjectSpeechProfiles.ProjectSpeechProfiles;

    const error = yield* profiles.index(projectId).pipe(Effect.flip);

    assert.strictEqual(error._tag, "ProjectSpeechProfileError");
    assert.strictEqual(error.operation, "resolve-project");
    assert.strictEqual(error.projectId, projectId);
  }).pipe(
    Effect.provide(
      serviceLayer({
        resolveProject: () => Option.none(),
        list: () => Effect.die("must not scan"),
        readFile: () => Effect.die("must not read"),
      }),
    ),
  ),
);

it.effect("indexes readable high-signal files, skips read errors, and persists the profile", () => {
  const entries: ReadonlyArray<ProjectEntry> = [
    { path: "package.json", kind: "file" },
    { path: "README.md", kind: "file" },
    { path: "src/ProjectSpeechProfiles.ts", kind: "file" },
  ];
  const readPaths: Array<string> = [];

  return Effect.gen(function* () {
    const profiles = yield* ProjectSpeechProfiles.ProjectSpeechProfiles;
    const store = yield* ProjectSpeechProfileStore.ProjectSpeechProfileStore;

    const indexed = yield* profiles.index(projectId);

    assert.strictEqual(indexed.source, "indexed");
    assert.strictEqual(indexed.repositoryKey, "github.com/acme/t3-speech");
    assert.strictEqual(indexed.warning, null);
    assert.include(indexed.technologies, "TypeScript");
    assert.include(indexed.technologies, "React");
    assert.include(indexed.technologies, "Effect");
    assert.deepStrictEqual(readPaths, [
      "package.json",
      "README.md",
      "src/ProjectSpeechProfiles.ts",
    ]);

    const persisted = yield* store.get(projectId);
    assert.deepStrictEqual(Option.getOrThrow(persisted), indexed);
  }).pipe(
    Effect.provide(
      serviceLayer({
        list: () => Effect.succeed({ entries: [...entries], truncated: false }),
        readFile: ({ cwd, relativePath }) => {
          readPaths.push(relativePath);
          if (relativePath === "README.md") {
            return Effect.fail(
              new WorkspaceFileSystem.WorkspacePathNotFileError({
                workspaceRoot: cwd,
                relativePath,
                resolvedPath: `${cwd}/${relativePath}`,
              }),
            );
          }
          const contents =
            relativePath === "package.json"
              ? '{"name":"t3-speech","dependencies":{"effect":"latest","react":"latest"}}'
              : 'import * as Effect from "effect/Effect"; export class ProjectSpeechProfiles {}';
          return Effect.succeed({
            relativePath,
            contents,
            byteLength: contents.length,
            truncated: false,
          });
        },
      }),
    ),
  );
});

it.effect(
  "manual indexing refreshes granular vocabulary and adds declarations beyond the summary files",
  () => {
    const refreshedRoots: string[] = [];
    return Effect.gen(function* () {
      const profiles = yield* ProjectSpeechProfiles.ProjectSpeechProfiles;
      const indexed = yield* profiles.index(projectId);
      assert.deepStrictEqual(refreshedRoots, [project.workspaceRoot]);
      assert.include(indexed.keyterms, "DeeplyNestedVoiceController");
      assert.isAtMost(indexed.keyterms.length, 100);
    }).pipe(
      Effect.provide(
        serviceLayer({
          list: () =>
            Effect.succeed({ entries: [{ kind: "file", path: "package.json" }], truncated: false }),
          readFile: successfulReadFile({ "package.json": '{"name":"t3-speech"}' }),
          vocabulary: {
            learnedTerms: () => Effect.succeed([]),
            clearLearnedTerms: () => Effect.void,
            learn: () => Effect.void,
            snapshot: () => Effect.die("manual indexing must refresh"),
            refreshInBackground: () => Effect.die("manual indexing must wait for its result"),
            refresh: ({ workspaceRoot }) => {
              refreshedRoots.push(workspaceRoot);
              return Effect.succeed({
                version: 1,
                truncated: false,
                entries: [
                  {
                    kind: "class",
                    name: "DeeplyNestedVoiceController",
                    path: "src/deep/Voice.ts",
                    line: 1,
                  },
                ],
              });
            },
          },
        }),
      ),
    );
  },
);

it.effect("does not create the native workspace search index while building speech context", () => {
  const entries: ReadonlyArray<ProjectEntry> = [
    { path: "package.json", kind: "file" },
    { path: "src/ProjectSpeechProfiles.ts", kind: "file" },
  ];

  return Effect.gen(function* () {
    const profiles = yield* ProjectSpeechProfiles.ProjectSpeechProfiles;

    const indexed = yield* profiles.index(projectId);

    assert.strictEqual(indexed.source, "indexed");
    assert.include(indexed.keyterms, "ProjectSpeechProfiles");
  }).pipe(
    Effect.provide(
      serviceLayer({
        list: () => Effect.die("native workspace search index must not run"),
        scan: () => Effect.succeed({ entries: [...entries], truncated: false }),
        readFile: successfulReadFile({
          "package.json": '{"name":"t3-speech","dependencies":{"effect":"latest"}}',
          "src/ProjectSpeechProfiles.ts": "export class ProjectSpeechProfiles {}",
        }),
      }),
    ),
  );
});

it.effect("persists a basic profile with a non-secret warning when scanning fails", () =>
  Effect.gen(function* () {
    const profiles = yield* ProjectSpeechProfiles.ProjectSpeechProfiles;
    const store = yield* ProjectSpeechProfileStore.ProjectSpeechProfileStore;

    const fallback = yield* profiles.index(projectId);

    assert.strictEqual(fallback.source, "basic");
    assert.strictEqual(fallback.warning, ProjectSpeechProfiles.INDEX_FALLBACK_WARNING);
    assert.notInclude(fallback.warning ?? "", project.workspaceRoot);
    const persisted = yield* store.get(projectId);
    assert.deepStrictEqual(Option.getOrThrow(persisted), fallback);
  }).pipe(
    Effect.provide(
      serviceLayer({
        list: () =>
          Effect.fail(
            new WorkspacePaths.WorkspaceRootNotExistsError({
              workspaceRoot: project.workspaceRoot,
              normalizedWorkspaceRoot: project.workspaceRoot,
            }),
          ),
        readFile: () => Effect.die("must not read"),
      }),
    ),
  ),
);

it.effect("persists a basic profile and remains usable when the workspace scanner defects", () => {
  let scanCalls = 0;

  return Effect.gen(function* () {
    const profiles = yield* ProjectSpeechProfiles.ProjectSpeechProfiles;
    const store = yield* ProjectSpeechProfileStore.ProjectSpeechProfileStore;

    const fallback = yield* profiles.index(projectId);

    assert.strictEqual(fallback.source, "basic");
    assert.strictEqual(fallback.warning, ProjectSpeechProfiles.INDEX_FALLBACK_WARNING);
    assert.strictEqual(scanCalls, 1);
    const persisted = yield* store.get(projectId);
    assert.deepStrictEqual(Option.getOrThrow(persisted), fallback);
    assert.deepStrictEqual(yield* profiles.list(), [fallback]);
  }).pipe(
    Effect.provide(
      serviceLayer({
        list: () => Effect.die("native workspace search index must not run"),
        scan: () => {
          scanCalls += 1;
          return Effect.die("unexpected workspace scanner defect");
        },
        readFile: () => Effect.die("must not read"),
      }),
    ),
  );
});

it.effect("falls back to basic context after five seconds without scanning twice", () =>
  Effect.gen(function* () {
    const scanStarted = yield* Deferred.make<void>();
    let scanCalls = 0;
    const indexFiber = yield* Effect.gen(function* () {
      const profiles = yield* ProjectSpeechProfiles.ProjectSpeechProfiles;
      return yield* profiles.index(projectId);
    }).pipe(
      Effect.provide(
        serviceLayer({
          list: () => Effect.die("native workspace search index must not run"),
          scan: () => {
            scanCalls += 1;
            return Deferred.succeed(scanStarted, undefined).pipe(Effect.andThen(Effect.never));
          },
          readFile: () => Effect.die("must not read"),
        }),
      ),
      Effect.forkChild,
    );
    yield* Deferred.await(scanStarted);

    yield* TestClock.adjust("5 seconds");

    const completed = indexFiber.pollUnsafe();
    assert.isDefined(completed);
    if (completed === undefined) return;
    const fallback = yield* Fiber.join(indexFiber);
    assert.strictEqual(fallback.source, "basic");
    assert.strictEqual(fallback.warning, ProjectSpeechProfiles.INDEX_FALLBACK_WARNING);
    assert.strictEqual(scanCalls, 1);
  }).pipe(Effect.provide(TestClock.layer())),
);

it.effect("reuses fresh context and automatically indexes a project without a profile", () => {
  let listCalls = 0;
  const entries: ReadonlyArray<ProjectEntry> = [{ path: "package.json", kind: "file" }];

  return Effect.gen(function* () {
    const profiles = yield* ProjectSpeechProfiles.ProjectSpeechProfiles;
    const store = yield* ProjectSpeechProfileStore.ProjectSpeechProfileStore;

    const indexed = yield* profiles.index(projectId);
    const indexedContext = yield* profiles.contextForProject(projectId);

    assert.deepStrictEqual(indexedContext, {
      source: indexed.source,
      prompt: indexed.contextPrompt,
      keyterms: indexed.keyterms,
    });
    assert.strictEqual(listCalls, 1);

    const otherProjectId = ProjectId.make("project-context-basic");
    const basicContext = yield* profiles.contextForProject(otherProjectId);
    assert.strictEqual(basicContext.source, "indexed");
    assert.strictEqual(listCalls, 2);
    const persistedBasic = yield* store.get(otherProjectId);
    assert.strictEqual(Option.getOrThrow(persistedBasic).source, "indexed");
  }).pipe(
    Effect.provide(
      serviceLayer({
        resolveProject: (requestedProjectId) =>
          Option.some(
            requestedProjectId === projectId
              ? project
              : {
                  ...project,
                  id: requestedProjectId,
                  title: "Context Basic",
                  workspaceRoot: "/workspace/context-basic",
                  repositoryIdentity: null,
                },
          ),
        list: () => {
          listCalls += 1;
          return Effect.succeed({ entries: [...entries], truncated: false });
        },
        readFile: successfulReadFile({
          "package.json": '{"name":"t3-speech","dependencies":{"effect":"latest"}}',
        }),
      }),
    ),
  );
});

it.effect("reads a deterministic bounded set of manifests, README files, and source files", () => {
  const sourceEntries: ReadonlyArray<ProjectEntry> = Array.from(
    { length: ProjectSpeechProfiles.PROJECT_SPEECH_PROFILE_INDEX_FILE_LIMIT + 20 },
    (_, index) => ({
      path: `src/file-${String(index).padStart(3, "0")}.ts`,
      kind: "file" as const,
    }),
  ).toReversed();
  const entries: ReadonlyArray<ProjectEntry> = [
    ...sourceEntries,
    { path: "notes/internal.txt", kind: "file" },
    { path: "README.md", kind: "file" },
    { path: "package.json", kind: "file" },
    { path: "assets", kind: "directory" },
  ];
  const readPaths: Array<string> = [];

  return Effect.gen(function* () {
    const profiles = yield* ProjectSpeechProfiles.ProjectSpeechProfiles;

    yield* profiles.index(projectId);
    const firstScan = [...readPaths];
    readPaths.length = 0;
    yield* profiles.index(projectId);

    assert.strictEqual(
      firstScan.length,
      ProjectSpeechProfiles.PROJECT_SPEECH_PROFILE_INDEX_FILE_LIMIT,
    );
    assert.deepStrictEqual(readPaths, firstScan);
    assert.deepStrictEqual(firstScan.slice(0, 2), ["package.json", "README.md"]);
    assert.notInclude(firstScan, "notes/internal.txt");
  }).pipe(
    Effect.provide(
      serviceLayer({
        list: () => Effect.succeed({ entries: [...entries], truncated: false }),
        readFile: (input) => {
          readPaths.push(input.relativePath);
          return successfulReadFile({})(input);
        },
      }),
    ),
  );
});

it.effect(
  "serves stale indexed context while refreshing it, and keeps an explicitly selected basic profile",
  () => {
    let contents = '{"name":"BeforeRename"}';
    return Effect.gen(function* () {
      const profiles = yield* ProjectSpeechProfiles.ProjectSpeechProfiles;
      const original = yield* profiles.index(projectId);
      contents = '{"name":"AfterRename"}';
      yield* TestClock.adjust("6 minutes");
      const stale = yield* profiles.contextForProject(projectId);
      assert.include(stale.keyterms, "BeforeRename");
      yield* TestClock.adjust("1 second");
      const refreshed = yield* profiles.contextForProject(projectId);
      assert.include(refreshed.keyterms, "AfterRename");
      assert.notInclude(refreshed.keyterms, "BeforeRename");
      assert.notStrictEqual(
        Option.getOrThrow(yield* profiles.get(projectId)).updatedAt,
        original.updatedAt,
      );
      yield* profiles.createBasic(projectId);
      yield* TestClock.adjust("6 minutes");
      assert.strictEqual((yield* profiles.contextForProject(projectId)).source, "basic");
    }).pipe(
      Effect.provide(
        serviceLayer({
          list: () =>
            Effect.succeed({ entries: [{ path: "package.json", kind: "file" }], truncated: false }),
          readFile: (input) => successfulReadFile({ "package.json": contents })(input),
        }),
      ),
    );
  },
);
