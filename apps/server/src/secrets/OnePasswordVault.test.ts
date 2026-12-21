// @effect-diagnostics nodeBuiltinImport:off -- the fake `op` reads the template createItem wrote.
import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import * as NodePath from "@effect/platform-node/NodePath";
import { assert, describe, it } from "@effect/vitest";
import {
  DEFAULT_SERVER_SETTINGS,
  EnvironmentId,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
  TurnItemId,
  type OnePasswordVaultSearchResult,
  type OnePasswordVaultSettings,
  type OnePasswordVaultStatus,
  type VaultMcpUseResult,
} from "@t3tools/contracts";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as PubSub from "effect/PubSub";
import * as Redacted from "effect/Redacted";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { ChildProcessSpawner } from "effect/process";
import * as NodeFS from "node:fs";

import * as ServerConfig from "../config.ts";
import type { McpCapability, McpThreadInvocationScope } from "../mcp/McpInvocationContext.ts";
import * as PreviewAutomationBroker from "../mcp/PreviewAutomationBroker.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as OnePasswordVault from "./OnePasswordVault.ts";
import * as SecretRequests from "./SecretRequests.ts";

const encoder = new TextEncoder();

const GITHUB_ID = "g".repeat(26);
const AWS_ID = "a".repeat(26);
const NEW_ID = "n".repeat(26);
const SSH_ID = "s".repeat(26);
const GITHUB_PASSWORD = "hunter2-github-password";
const AWS_SECRET = "aws-secret-access-key-value";
const AWS_USERNAME = "AKIAEXAMPLE";
const NEW_PASSWORD = "generated-by-1password-value";
const SSH_OPENSSH_KEY = "fake-openssh-private-key";
// RFC 4226 test seed "12345678901234567890"; counter 0 (time 0) yields 755224.
const OTP_URI = "otpauth://totp/GitHub:octocat?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";

const LOADED_ITEMS = [
  {
    id: GITHUB_ID,
    title: "GitHub",
    category: "LOGIN",
    vault: { id: "vault-private", name: "Private" },
    additional_information: "octocat",
    urls: [{ href: "https://github.com/login", primary: true }],
    tags: ["dev"],
    fields: [
      { id: "username", type: "STRING", purpose: "USERNAME", label: "username", value: "octocat" },
      {
        id: "password",
        type: "CONCEALED",
        purpose: "PASSWORD",
        label: "password",
        value: GITHUB_PASSWORD,
      },
      { id: "totp", type: "OTP", label: "one-time password", value: OTP_URI },
    ],
  },
  {
    id: AWS_ID,
    title: "AWS",
    category: "API_CREDENTIAL",
    vault: { id: "vault-work", name: "Work" },
    fields: [
      { id: "username", type: "STRING", label: "username", value: AWS_USERNAME },
      { id: "credential", type: "CONCEALED", label: "credential", value: AWS_SECRET },
    ],
  },
];

const emptyNote = {
  id: "n".repeat(26),
  category: "SECURE_NOTE",
  title: "Empty note",
  vault: { id: "vault-private", name: "Private" },
  fields: [
    {
      id: "notesPlain",
      label: "notesPlain",
      purpose: "NOTES",
      type: "STRING",
      reference: "op://test/item/notesPlain",
    },
  ],
};

const sshKeyItem = {
  id: SSH_ID,
  title: "Deploy key",
  category: "SSH_KEY",
  vault: { id: "vault-private", name: "Private" },
  fields: [
    {
      id: "private_key",
      type: "SSHKEY",
      label: "private key",
      value: "fake-pkcs8-private-key",
      ssh_formats: { openssh: { value: SSH_OPENSSH_KEY } },
    },
  ],
};

// Listed in neither order. Charlie's offset makes it older than Delta, though later as text.
const DATED_ITEMS = [
  { title: "Foxtrot", category: "LOGIN", vault: "private", updated_at: "2026-11-03T08:00:00Z" },
  { title: "Echo", category: "LOGIN", vault: "work" },
  { title: "Delta", category: "API_CREDENTIAL", vault: "work", updated_at: "2026-11-04T23:30:00Z" },
  { title: "Charlie", category: "LOGIN", vault: "work", updated_at: "2026-11-05T01:00:00+02:00" },
  { title: "Bravo", category: "LOGIN", vault: "private" },
  { title: "Alpha", category: "SERVER", vault: "private", updated_at: "2026-11-03T08:00:00Z" },
].map(({ vault, ...item }) => ({
  ...item,
  id: `item-${item.title.toLowerCase()}`,
  vault: { id: `vault-${vault}`, name: vault },
  tags: item.updated_at === undefined ? [] : ["dated"],
}));

const createdItem = {
  id: NEW_ID,
  title: "Newsite",
  category: "LOGIN",
  vault: { id: "vault-work", name: "Work" },
  urls: [{ href: "https://new.example.com", primary: true }],
  fields: [
    {
      id: "username",
      type: "STRING",
      purpose: "USERNAME",
      label: "username",
      value: "me@example.com",
    },
    {
      id: "password",
      type: "CONCEALED",
      purpose: "PASSWORD",
      label: "password",
      value: NEW_PASSWORD,
    },
  ],
};

const scope: McpThreadInvocationScope = {
  environmentId: EnvironmentId.make("environment-vault"),
  capabilities: new Set<McpCapability>(["vault"]),
  issuedAt: 0,
  requestNamespace: "test",
  thread: {
    threadId: ThreadId.make("thread-vault"),
    providerSessionId: "provider-session-1",
    providerInstanceId: ProviderInstanceId.make("codex"),
  },
  client: undefined,
};

type AskStatus = "saved" | "declined" | "cancelled" | "timed_out";
type AskInput = Parameters<SecretRequests.SecretRequests["Service"]["ask"]>[0];
type FillInput = Parameters<
  PreviewAutomationBroker.PreviewAutomationBroker["Service"]["fillSecret"]
>[0];

interface Harness {
  readonly vault: OnePasswordVault.OnePasswordVault["Service"];
  /** Each `op` spawn as one command line. */
  readonly spawns: ReadonlyArray<string>;
  readonly spawned: Deferred.Deferred<void>;
  /** Holds every load's `op` open until released, when the harness was made with `gate`. */
  readonly release: Deferred.Deferred<void>;
  readonly templates: ReadonlyArray<string>;
  readonly asks: ReadonlyArray<{ readonly input: AskInput; readonly spawnsBefore: number }>;
  readonly fills: ReadonlyArray<FillInput>;
  readonly setVaultSettings: (patch: Partial<OnePasswordVaultSettings>) => Effect.Effect<void>;
  /** Completes once the service removed this path. */
  readonly removal: (path: string) => Deferred.Deferred<void>;
  readonly filesDir: string;
  readonly workdir: string;
}

const withVault = <A, E>(
  options: {
    readonly settings: Partial<OnePasswordVaultSettings>;
    readonly answers?: ReadonlyArray<AskStatus>;
    readonly gate?: boolean;
    /** What `op` holds instead of `LOADED_ITEMS`. */
    readonly items?: ReadonlyArray<{ readonly id: string; readonly fields?: unknown }>;
  },
  body: (harness: Harness) => Effect.Effect<A, E, FileSystem.FileSystem | Path.Path>,
) =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const baseDir = yield* fileSystem.realPath(
      yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-vault-test-" }),
    );
    const workdir = path.join(baseDir, "workdir");
    yield* fileSystem.makeDirectory(workdir);

    const spawns: Array<string> = [];
    const templates: Array<string> = [];
    const spawned = yield* Deferred.make<void>();
    const release = yield* Deferred.make<void>();
    const layerSpawner = Layer.succeed(
      ChildProcessSpawner.ChildProcessSpawner,
      ChildProcessSpawner.make((command) =>
        Effect.gen(function* () {
          if (command._tag !== "StandardCommand")
            return yield* Effect.die("unexpected piped command");
          const args = command.args.map(String);
          const line = [command.command, ...args].join(" ");
          spawns.push(line);
          Deferred.doneUnsafe(spawned, Effect.void);
          const template = args.find((arg) => arg.startsWith("--template="));
          if (template !== undefined) {
            templates.push(NodeFS.readFileSync(template.slice("--template=".length), "utf8"));
          }
          const items = options.items ?? LOADED_ITEMS;
          const load = line.includes("item list");
          const readId = /item get (\S+)/.exec(line)?.[1];
          const stdin = command.options.stdin;
          const batch =
            readId === "-" && typeof stdin === "object" && !("stream" in stdin)
              ? (JSON.parse(
                  new TextDecoder().decode(Buffer.concat(yield* Stream.runCollect(stdin))),
                ) as Array<{ id: string }>)
              : undefined;
          // Like `op`, the list carries no fields; `item get` returns the whole item.
          const stdout = load
            ? JSON.stringify(items.map(({ fields: _fields, ...listed }) => listed))
            : batch
              ? batch
                  .toReversed()
                  .map(({ id }) => JSON.stringify(items.find((item) => item.id === id) ?? {}))
                  .join("\n")
              : readId !== undefined
                ? JSON.stringify(items.find((item) => item.id === readId) ?? {})
                : line.includes("item create")
                  ? JSON.stringify(createdItem)
                  : "";
          const exitCode =
            load && options.gate === true
              ? Deferred.await(release).pipe(Effect.as(ChildProcessSpawner.ExitCode(0)))
              : Effect.succeed(ChildProcessSpawner.ExitCode(0));
          return ChildProcessSpawner.makeHandle({
            pid: ChildProcessSpawner.ProcessId(1),
            exitCode,
            exitStatus: exitCode.pipe(Effect.map((code) => ({ _tag: "Exited" as const, code }))),
            isRunning: Effect.succeed(false),
            kill: () => Effect.void,
            unref: Effect.succeed(Effect.void),
            stdin: Sink.drain,
            stdout: Stream.make(encoder.encode(stdout)),
            stderr: Stream.empty,
            all: Stream.empty,
            getInputFd: () => Sink.drain,
            getOutputFd: () => Stream.empty,
          });
        }),
      ),
    );

    const removals = new Map<string, Deferred.Deferred<void>>();
    const removal = (file: string) => {
      const existing = removals.get(file);
      if (existing !== undefined) return existing;
      const created = Deferred.makeUnsafe<void>();
      removals.set(file, created);
      return created;
    };
    const layerFileSystem = Layer.succeed(FileSystem.FileSystem, {
      ...fileSystem,
      remove: (file, removeOptions) =>
        fileSystem
          .remove(file, removeOptions)
          .pipe(Effect.tap(() => Deferred.succeed(removal(file), undefined))),
    });

    let vaultSettings: OnePasswordVaultSettings = {
      enabled: false,
      account: "",
      agentAccess: false,
      ...options.settings,
    };
    const settingsChanges = yield* PubSub.unbounded<typeof DEFAULT_SERVER_SETTINGS>();
    const currentSettings = () => ({ ...DEFAULT_SERVER_SETTINGS, onePasswordVault: vaultSettings });
    const setVaultSettings = (patch: Partial<OnePasswordVaultSettings>) =>
      Effect.suspend(() => {
        vaultSettings = { ...vaultSettings, ...patch };
        return PubSub.publish(settingsChanges, currentSettings());
      }).pipe(Effect.asVoid);

    const answers = [...(options.answers ?? [])];
    const asks: Array<{ readonly input: AskInput; readonly spawnsBefore: number }> = [];
    const fills: Array<FillInput> = [];

    const layerDependencies = Layer.mergeAll(
      ServerConfig.layerTest(baseDir, baseDir),
      Layer.mock(ServerSettings.ServerSettingsService)({
        getSettings: Effect.sync(currentSettings),
        streamChanges: Stream.fromPubSub(settingsChanges),
        subscribeChanges: PubSub.subscribe(settingsChanges).pipe(
          Effect.map(Stream.fromSubscription),
        ),
      }),
      Layer.mock(SecretRequests.SecretRequests)({
        ask: (input) =>
          Effect.sync(() => {
            asks.push({ input, spawnsBefore: spawns.length });
            return {
              status: answers.shift() ?? "saved",
              threadId: input.scope.thread.threadId,
              turnItemId: TurnItemId.make(`turn-item:vault:${asks.length}`),
            };
          }),
      }),
      Layer.mock(PreviewAutomationBroker.PreviewAutomationBroker)({
        fillSecret: (input) => Effect.sync(() => void fills.push(input)),
      }),
      Layer.mock(Orchestrator.OrchestratorV2)({
        getThreadShell: () =>
          Effect.succeed({
            projectId: ProjectId.make("project-vault"),
            worktreePath: workdir,
            deletedAt: null,
          } as never),
      }),
      Layer.mock(ProjectStore.ProjectStoreV2)({
        get: () => Effect.succeedSome({ workspaceRoot: "/unused" } as never),
      }),
    ).pipe(Layer.provideMerge(Layer.mergeAll(layerFileSystem, NodePath.layer, layerSpawner)));

    return yield* Effect.gen(function* () {
      const config = yield* ServerConfig.ServerConfig;
      return yield* body({
        vault: yield* OnePasswordVault.OnePasswordVault,
        spawns,
        spawned,
        release,
        templates,
        asks,
        fills,
        setVaultSettings,
        removal,
        filesDir: path.join(config.secretsDir, "vault-files"),
        workdir,
      });
    }).pipe(Effect.provide(OnePasswordVault.layer.pipe(Layer.provideMerge(layerDependencies))));
  }).pipe(Effect.scoped, Effect.provide(Layer.merge(NodeFileSystem.layer, NodePath.layer)));

const awaitStatus = <S extends OnePasswordVaultStatus["state"]>(
  vault: OnePasswordVault.OnePasswordVault["Service"],
  state: S,
) =>
  vault.status.pipe(
    Stream.filter(
      (status): status is Extract<OnePasswordVaultStatus, { readonly state: S }> =>
        status.state === state,
    ),
    Stream.runHead,
    Effect.map(Option.getOrThrow),
  );

/** Loads the list the way the Load button does; T3 never loads it at startup. */
const loaded = (vault: OnePasswordVault.OnePasswordVault["Service"]) =>
  vault.reload.pipe(Effect.andThen(awaitStatus(vault, "ready")));

const titles = (result: OnePasswordVaultSearchResult) => result.items.map((item) => item.title);

const fileResults = (result: VaultMcpUseResult) =>
  result.results.map((value) =>
    value.action === "file" ? value : assert.fail(`expected a file result, got ${value.action}`),
  );

const reads = (spawns: ReadonlyArray<string>) =>
  spawns.flatMap((line) => /item get (\S+)/.exec(line)?.[1] ?? []);

describe("OnePasswordVault", () => {
  it.effect("never runs op while the integration is off", () =>
    withVault({ settings: { enabled: false } }, ({ vault, spawns }) =>
      Effect.gen(function* () {
        assert.deepStrictEqual(yield* awaitStatus(vault, "disabled"), { state: "disabled" });
        assert.strictEqual((yield* vault.search({}).pipe(Effect.flip)).reason, "disabled");
        assert.strictEqual((yield* vault.reload.pipe(Effect.flip)).reason, "disabled");
        assert.strictEqual(spawns.length, 0);
      }),
    ),
  );

  it.effect("runs no op at startup and lists the items without values on first agent use", () =>
    withVault({ settings: { enabled: true, agentAccess: true } }, ({ vault, spawns }) =>
      Effect.gen(function* () {
        yield* awaitStatus(vault, "idle");
        // Lets any work forked while the service started run before checking that none ran `op`.
        yield* TestClock.adjust("1 minute");
        assert.strictEqual(spawns.length, 0);
        assert.strictEqual(
          (yield* vault.status.pipe(Stream.runHead, Effect.map(Option.getOrThrow))).state,
          "idle",
        );
        const searched = yield* vault.agentSearch(scope, { query: "github" });
        assert.deepStrictEqual(
          searched.items.map((item) => item.id),
          [GITHUB_ID],
        );
        const ready = yield* awaitStatus(vault, "ready");
        assert.strictEqual(ready.itemCount, 2);
        assert.deepStrictEqual(ready.vaults, [
          { id: "vault-private", name: "Private", itemCount: 1 },
          { id: "vault-work", name: "Work", itemCount: 1 },
        ]);
        assert.strictEqual(spawns.length, 1);
        assert.include(spawns[0], "item list");
        assert.notInclude(spawns[0], "--reveal");

        const found = yield* vault.search({ query: "OCTO github.com" });
        assert.deepStrictEqual(
          found.items.map((item) => item.id),
          [GITHUB_ID],
        );
        assert.isUndefined(found.items[0]?.fields);
        assert.strictEqual(found.total, 1);
        const all = yield* vault.search({ limit: 1, offset: 1 });
        assert.deepStrictEqual(
          all.items.map((item) => item.title),
          ["GitHub"],
        );
        assert.strictEqual(all.total, 2);
      }),
    ),
  );

  it.effect("filters by category and lists the most recently changed first", () =>
    withVault({ settings: { enabled: true }, items: DATED_ITEMS }, ({ vault }) =>
      Effect.gen(function* () {
        const ready = yield* loaded(vault);
        assert.deepStrictEqual(ready.categories, [
          { id: "LOGIN", itemCount: 4 },
          { id: "API_CREDENTIAL", itemCount: 1 },
          { id: "SERVER", itemCount: 1 },
        ]);

        const logins = yield* vault.search({ category: "login" });
        assert.deepStrictEqual(titles(logins), ["Bravo", "Charlie", "Echo", "Foxtrot"]);
        assert.strictEqual(logins.total, 4);
        assert.deepStrictEqual(
          titles(yield* vault.search({ category: "LOGIN", vaultId: "vault-work", query: "dated" })),
          ["Charlie"],
        );

        const pages = yield* Effect.forEach([0, 2, 4], (offset) =>
          vault.search({ sort: "updated", limit: 2, offset }),
        );
        assert.deepStrictEqual(pages.map(titles), [
          ["Delta", "Charlie"],
          ["Alpha", "Foxtrot"],
          ["Bravo", "Echo"],
        ]);
        assert.deepStrictEqual(
          pages.map((page) => page.total),
          [6, 6, 6],
        );
        const recentLogins = yield* vault.search({
          category: "login",
          sort: "updated",
          limit: 2,
          offset: 1,
        });
        assert.deepStrictEqual(titles(recentLogins), ["Foxtrot", "Bravo"]);
        assert.strictEqual(recentLogins.total, 4);
      }),
    ),
  );

  it.effect("stays idle after enabling at runtime and joins concurrent reloads", () =>
    withVault(
      { settings: { enabled: false }, gate: true },
      ({ vault, spawns, spawned, release, setVaultSettings }) =>
        Effect.gen(function* () {
          yield* setVaultSettings({ enabled: true });
          yield* awaitStatus(vault, "idle");
          assert.strictEqual(spawns.length, 0);
          assert.strictEqual((yield* vault.search({}).pipe(Effect.flip)).reason, "not_loaded");

          yield* Effect.all([vault.reload, vault.reload], { concurrency: "unbounded" });
          yield* Deferred.await(spawned);
          yield* awaitStatus(vault, "loading");
          assert.strictEqual((yield* vault.search({}).pipe(Effect.flip)).reason, "loading");
          yield* vault.reload;
          yield* Deferred.succeed(release, undefined);

          assert.strictEqual((yield* awaitStatus(vault, "ready")).itemCount, 2);
          assert.strictEqual(spawns.length, 1);
        }),
    ),
  );

  it.effect("drops the cache and wipes private files when disabled", () =>
    withVault(
      { settings: { enabled: true, agentAccess: true } },
      ({ vault, spawns, setVaultSettings, filesDir }) =>
        Effect.gen(function* () {
          const fileSystem = yield* FileSystem.FileSystem;
          yield* loaded(vault);
          const [github] = fileResults(
            yield* vault.agentUse(scope, { action: "file", items: [{ itemId: GITHUB_ID }] }),
          );
          assert.isTrue(yield* fileSystem.exists(github!.file));

          yield* setVaultSettings({ enabled: false });
          yield* awaitStatus(vault, "disabled");
          assert.isFalse(yield* fileSystem.exists(filesDir));
          assert.strictEqual((yield* vault.search({}).pipe(Effect.flip)).reason, "disabled");

          yield* setVaultSettings({ enabled: true });
          yield* awaitStatus(vault, "idle");
          assert.strictEqual((yield* vault.search({}).pipe(Effect.flip)).reason, "not_loaded");
          assert.strictEqual(spawns.length, 2);
        }),
    ),
  );

  it.effect("reveals values and current one-time codes, but not to agents without access", () =>
    withVault({ settings: { enabled: true, agentAccess: false } }, ({ vault }) =>
      Effect.gen(function* () {
        yield* loaded(vault);
        assert.deepStrictEqual(yield* vault.reveal({ itemId: GITHUB_ID, fieldId: "password" }), {
          kind: "value",
          value: GITHUB_PASSWORD,
        });
        assert.deepStrictEqual(yield* vault.reveal({ itemId: GITHUB_ID, fieldId: "username" }), {
          kind: "value",
          value: "octocat",
        });
        // An API credential marks no field as the username.
        assert.deepStrictEqual(yield* vault.reveal({ itemId: AWS_ID, fieldId: "username" }), {
          kind: "value",
          value: AWS_USERNAME,
        });
        assert.deepStrictEqual(yield* vault.reveal({ itemId: GITHUB_ID, fieldId: "totp" }), {
          kind: "otp",
          code: "755224",
          periodSeconds: 30,
          expiresInSeconds: 30,
        });

        const denied = yield* vault.agentSearch(scope, {}).pipe(Effect.flip);
        assert.strictEqual(denied.reason, "agent_access_disabled");
        const deniedUse = yield* vault
          .agentUse(scope, { action: "otp", items: [{ itemId: GITHUB_ID }] })
          .pipe(Effect.flip);
        assert.strictEqual(deniedUse.reason, "agent_access_disabled");
      }),
    ),
  );

  it.effect("hands agents owner-only files, codes and origin-bound fills without values", () =>
    withVault(
      { settings: { enabled: true, agentAccess: true } },
      ({ vault, fills, removal, filesDir }) =>
        Effect.gen(function* () {
          const fileSystem = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          yield* loaded(vault);
          assert.deepStrictEqual(
            yield* vault.agentUse(scope, { action: "otp", items: [{ itemId: GITHUB_ID }] }),
            {
              results: [
                {
                  action: "otp",
                  itemId: GITHUB_ID,
                  code: "755224",
                  expiresInSeconds: 30,
                  itemTitle: "GitHub",
                },
              ],
            },
          );

          const [result] = fileResults(
            yield* vault.agentUse(scope, { action: "file", items: [{ itemId: GITHUB_ID }] }),
          );
          assert.deepStrictEqual(
            { ...result!, file: path.dirname(result!.file) },
            {
              action: "file",
              itemId: GITHUB_ID,
              file: filesDir,
              itemTitle: "GitHub",
              fieldLabel: "password",
              expiresInSeconds: 600,
            },
          );
          const file = result!.file;
          assert.match(path.basename(file), /^[0-9a-f]{32}$/);
          assert.strictEqual((yield* fileSystem.stat(file)).mode & 0o777, 0o600);
          assert.strictEqual((yield* fileSystem.stat(filesDir)).mode & 0o777, 0o700);
          assert.strictEqual(yield* fileSystem.readFileString(file), GITHUB_PASSWORD);

          yield* TestClock.adjust("599 seconds");
          assert.isTrue(yield* fileSystem.exists(file));
          yield* TestClock.adjust("1 second");
          yield* Deferred.await(removal(file));
          assert.isFalse(yield* fileSystem.exists(file));

          const filled = yield* vault.agentUse(scope, {
            action: "fill",
            items: [{ itemId: GITHUB_ID }],
            locator: "e12",
          });
          assert.deepStrictEqual(filled, {
            results: [
              { action: "fill", itemId: GITHUB_ID, itemTitle: "GitHub", fieldLabel: "password" },
            ],
          });
          assert.deepStrictEqual(fills[0]?.allowedHosts, ["github.com"]);
          assert.strictEqual(Redacted.value(fills[0]!.value), GITHUB_PASSWORD);
          const noWebsite = yield* vault
            .agentUse(scope, { action: "fill", items: [{ itemId: AWS_ID }], locator: "e12" })
            .pipe(Effect.flip);
          assert.strictEqual(noWebsite.reason, "no_website");
          const twoFills = yield* vault
            .agentUse(scope, {
              action: "fill",
              items: [{ itemId: GITHUB_ID }, { itemId: AWS_ID }],
              locator: "e12",
            })
            .pipe(Effect.flip);
          assert.strictEqual(twoFills.reason, "invalid_request");
          assert.strictEqual(fills.length, 1);
        }),
    ),
  );

  it.effect("reads only the items asked for, each once, until the next load", () =>
    withVault({ settings: { enabled: true, agentAccess: true } }, ({ vault, spawns }) =>
      Effect.gen(function* () {
        const fileSystem = yield* FileSystem.FileSystem;
        yield* loaded(vault);
        const unknown = yield* vault
          .agentUse(scope, { action: "file", items: [{ itemId: GITHUB_ID }, { itemId: NEW_ID }] })
          .pipe(Effect.flip);
        assert.strictEqual(unknown.reason, "item_not_found");
        assert.deepStrictEqual(reads(spawns), []);

        const prepared = yield* vault.agentUse(scope, {
          action: "prepare",
          items: [{ itemId: AWS_ID }],
        });
        assert.deepStrictEqual(
          prepared.results.map((result) =>
            result.action === "prepare" ? result.fields.map((field) => field.id) : [],
          ),
          [["username", "credential"]],
        );
        assert.notInclude(JSON.stringify(prepared), AWS_SECRET);
        assert.deepStrictEqual(reads(spawns), [AWS_ID]);

        const otp = { action: "otp", items: [{ itemId: GITHUB_ID }] } as const;
        yield* Effect.all([vault.agentUse(scope, otp), vault.agentUse(scope, otp)], {
          concurrency: "unbounded",
        });
        assert.deepStrictEqual(reads(spawns), [AWS_ID, GITHUB_ID]);

        const files = fileResults(
          yield* vault.agentUse(scope, {
            action: "file",
            items: [{ itemId: AWS_ID }, { itemId: GITHUB_ID }],
          }),
        );
        assert.deepStrictEqual(
          files.map((file) => [file.itemId, file.fieldLabel]),
          [
            [AWS_ID, "credential"],
            [GITHUB_ID, "password"],
          ],
        );
        assert.deepStrictEqual(
          yield* Effect.forEach(files, (file) => fileSystem.readFileString(file.file)),
          [AWS_SECRET, GITHUB_PASSWORD],
        );
        assert.strictEqual(
          (yield* vault.reveal({ itemId: GITHUB_ID, fieldId: "password" })).kind,
          "value",
        );
        assert.deepStrictEqual(reads(spawns), [AWS_ID, GITHUB_ID]);
        const [github] = (yield* vault.agentSearch(scope, { query: "github" })).items;
        assert.deepStrictEqual(
          github?.fields?.map((field) => field.id),
          ["username", "password", "totp"],
        );

        const refreshed = yield* vault.agentChange(scope, {
          action: "refresh",
          reason: "The user changed a password.",
        });
        assert.deepStrictEqual(refreshed, { status: "done", itemCount: 2 });
        yield* vault.agentUse(scope, otp);
        assert.deepStrictEqual(reads(spawns), [AWS_ID, GITHUB_ID, GITHUB_ID]);
      }),
    ),
  );

  it.effect("reports a missing note body at prepare time without repeating the read", () =>
    withVault(
      {
        settings: { enabled: true, agentAccess: true },
        items: [emptyNote],
      },
      ({ vault, spawns }) =>
        Effect.gen(function* () {
          yield* loaded(vault);
          const items = [{ itemId: emptyNote.id }];
          const prepared = yield* vault.agentUse(scope, { action: "prepare", items });
          assert.include(JSON.stringify(prepared), "returned no note text");
          for (const entry of [items[0]!, { itemId: emptyNote.id, fieldId: "notesPlain" }]) {
            const failure = yield* vault
              .agentUse(scope, { action: "file", items: [entry] })
              .pipe(Effect.flip);
            assert.strictEqual(failure.reason, "field_not_found");
            assert.include(failure.message, "returned no note text");
          }
          assert.deepStrictEqual(reads(spawns), [emptyNote.id]);
        }),
    ),
  );

  it.effect(
    "prepares four secure notes in one read and reuses their exact text in request order",
    () => {
      const notes = ["b", "c", "d", "e"].map((letter) => ({
        id: letter.repeat(26),
        vault: { id: "vault-private", name: "Private" },
        title: "Callback " + letter,
        category: "SECURE_NOTE",
        fields: [
          {
            id: "notesPlain",
            type: "STRING",
            purpose: "NOTES",
            value: "https://example.test/" + letter + "\nsecond line\n",
          },
        ],
      }));
      return withVault(
        { settings: { enabled: true, agentAccess: true }, items: [...LOADED_ITEMS, ...notes] },
        ({ vault, spawns }) =>
          Effect.gen(function* () {
            const fs = yield* FileSystem.FileSystem;
            yield* loaded(vault);
            const items = notes.map(({ id }) => ({ itemId: id }));
            const prepared = yield* vault.agentUse(scope, { action: "prepare", items });
            assert.deepStrictEqual(reads(spawns), ["-"]);
            assert.notInclude(JSON.stringify(prepared), "example.test");
            assert.notInclude(
              JSON.stringify(yield* vault.agentSearch(scope, { query: "callback" })),
              "example.test",
            );
            const files = fileResults(yield* vault.agentUse(scope, { action: "file", items }));
            assert.deepStrictEqual(
              files.map((file) => file.itemId),
              notes.map((note) => note.id),
            );
            assert.deepStrictEqual(
              yield* Effect.forEach(files, (file) => fs.readFileString(file.file)),
              notes.map((note) => note.fields[0]!.value),
            );
            assert.notInclude(JSON.stringify(files), "example.test");
            assert.deepStrictEqual(reads(spawns), ["-"]);
          }),
      );
    },
  );

  it.effect(
    "combines uncached items once while preserving duplicate requests and cached results",
    () =>
      withVault(
        { settings: { enabled: true, agentAccess: true }, items: [...LOADED_ITEMS, sshKeyItem] },
        ({ vault, spawns }) =>
          Effect.gen(function* () {
            yield* loaded(vault);
            yield* vault.readItem({ itemId: AWS_ID });
            const ids = [GITHUB_ID, AWS_ID, GITHUB_ID, SSH_ID];
            const prepared = yield* vault.agentUse(scope, {
              action: "prepare",
              items: ids.map((itemId) => ({ itemId })),
            });
            assert.deepStrictEqual(
              prepared.results.map((entry) => entry.itemId),
              ids,
            );
            assert.deepStrictEqual(reads(spawns), [AWS_ID, "-"]);
          }),
      ),
  );

  it.effect("answers script references only from items already read, without running op", () =>
    withVault(
      { settings: { enabled: true, agentAccess: true }, items: [...LOADED_ITEMS, sshKeyItem] },
      ({ vault, spawns, setVaultSettings }) =>
        Effect.gen(function* () {
          yield* loaded(vault);
          yield* vault.agentUse(scope, {
            action: "prepare",
            items: [{ itemId: GITHUB_ID }, { itemId: SSH_ID }],
          });
          const hits = {
            [`op://vault-private/${GITHUB_ID}/password`]: GITHUB_PASSWORD,
            "op://private/GitHub/Password": GITHUB_PASSWORD,
            "op://Private/GitHub/username": "octocat",
            "op://Private/Deploy key/private key?ssh-format=openssh": SSH_OPENSSH_KEY,
          };
          const misses = [
            "op://Work/AWS/credential",
            "op://Shared/GitHub/password",
            "op://Private/GitLab/password",
            "op://Private/GitHub/pin",
            "op://Private/GitHub/one-time password",
            "op://Private/GitHub/password?ssh-format=openssh",
            "op://Private/GitHub/password?attribute=otp",
          ];

          const result = yield* vault.scriptRead({ refs: [...Object.keys(hits), ...misses] });
          assert.deepStrictEqual(result, { values: hits });
          assert.strictEqual(spawns.length, 2);
          assert.deepStrictEqual(reads(spawns), ["-"]);

          yield* setVaultSettings({ agentAccess: false });
          const denied = yield* vault.scriptRead({ refs: Object.keys(hits) }).pipe(Effect.flip);
          assert.strictEqual(denied.reason, "agent_access_disabled");
        }),
    ),
  );

  it.effect("runs no op when the user declines or the card times out", () =>
    withVault(
      { settings: { enabled: true, agentAccess: true }, answers: ["declined", "timed_out"] },
      ({ vault, spawns, asks }) =>
        Effect.gen(function* () {
          yield* loaded(vault);
          const change = {
            action: "create",
            reason: "Store the new account",
            title: "Newsite",
            generatePassword: {},
          } as const;
          assert.deepStrictEqual(yield* vault.agentChange(scope, change), { status: "declined" });
          assert.deepStrictEqual(yield* vault.agentChange(scope, change), { status: "timed_out" });
          assert.strictEqual(spawns.length, 1);
          assert.deepStrictEqual(asks[0]?.input.confirm, {
            kind: "vault_write",
            lines: [
              "Create login “Newsite” in vault Private",
              "Password: generated by 1Password (32 characters)",
            ],
          });
        }),
    ),
  );

  it.effect("creates an item only after approval and adds it to the cache", () =>
    withVault({ settings: { enabled: true, agentAccess: true } }, ({ vault, spawns, asks }) =>
      Effect.gen(function* () {
        yield* loaded(vault);
        const result = yield* vault.agentChange(scope, {
          action: "create",
          reason: "Sign up for Newsite",
          vault: "work",
          title: "Newsite",
          username: "me@example.com",
          url: "https://new.example.com",
          generatePassword: { length: 20 },
          clientRequestId: "create-newsite",
        });

        assert.strictEqual(asks.length, 1);
        assert.strictEqual(asks[0]?.spawnsBefore, 1);
        assert.deepStrictEqual(
          {
            operation: asks[0]?.input.operation,
            label: asks[0]?.input.label,
            clientRequestId: asks[0]?.input.clientRequestId,
            confirm: asks[0]?.input.confirm,
          },
          {
            operation: "vault",
            label: "Approve 1Password change",
            clientRequestId: "create-newsite",
            confirm: {
              kind: "vault_write",
              lines: [
                "Create login “Newsite” in vault Work",
                "Username: me@example.com",
                "Website: https://new.example.com",
                "Password: generated by 1Password (20 characters)",
              ],
            },
          },
        );
        assert.strictEqual(spawns.length, 2);
        for (const arg of [
          "item create",
          "--category=Login",
          "--title=Newsite",
          "--vault=work",
          "--url=https://new.example.com",
          "--generate-password=letters,digits,symbols,20",
          "username=me@example.com",
        ]) {
          assert.include(spawns[1], arg);
        }
        assert.strictEqual(result.status, "done");
        assert.notInclude(JSON.stringify(result), NEW_PASSWORD);
        assert.strictEqual(result.status === "done" ? result.item?.id : undefined, NEW_ID);

        const found = yield* vault.agentSearch(scope, { query: "newsite" });
        assert.deepStrictEqual(
          found.items.map((item) => item.id),
          [NEW_ID],
        );
        assert.strictEqual((yield* awaitStatus(vault, "ready")).itemCount, 3);
      }),
    ),
  );

  it.effect("rejects a secretFile in the working directory before showing a card", () =>
    withVault(
      { settings: { enabled: true, agentAccess: true } },
      ({ vault, spawns, asks, templates, workdir }) =>
        Effect.gen(function* () {
          const fileSystem = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          yield* loaded(vault);
          const inside = path.join(workdir, "password.txt");
          yield* fileSystem.writeFileString(inside, "from-workdir\n");
          const change = { action: "create", reason: "Store it", title: "Newsite" } as const;

          const rejected = yield* vault
            .agentChange(scope, { ...change, secretFile: inside })
            .pipe(Effect.flip);
          assert.strictEqual(rejected.reason, "secret_file_rejected");
          assert.strictEqual(asks.length, 0);
          assert.strictEqual(spawns.length, 1);

          const outside = path.join(path.dirname(workdir), "password.txt");
          yield* fileSystem.writeFileString(outside, "from-outside\r\n");
          const created = yield* vault.agentChange(scope, { ...change, secretFile: outside });
          assert.strictEqual(created.status, "done");
          assert.deepStrictEqual(asks[0]?.input.confirm?.lines, [
            "Create login “Newsite” in vault Private",
            "Password: from file password.txt",
          ]);
          assert.strictEqual(asks[0]?.spawnsBefore, 1);
          assert.include(spawns[1], "--template=");
          assert.notInclude(spawns[1], "from-outside");
          assert.include(templates[0], '"value":"from-outside"');
        }),
    ),
  );
});
