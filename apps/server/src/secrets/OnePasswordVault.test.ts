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
const GITHUB_PASSWORD = "hunter2-github-password";
const AWS_SECRET = "aws-secret-access-key-value";
const AWS_USERNAME = "AKIAEXAMPLE";
const NEW_PASSWORD = "generated-by-1password-value";
// RFC 4226 test seed "12345678901234567890"; counter 0 (time 0) yields 755224.
const OTP_URI = "otpauth://totp/GitHub:octocat?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";

const LOADED_ITEMS = [
  {
    id: GITHUB_ID,
    title: "GitHub",
    category: "LOGIN",
    vault: { id: "vault-private", name: "Private" },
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
    /** What a load returns instead of `LOADED_ITEMS`. */
    readonly items?: ReadonlyArray<object>;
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
        Effect.suspend(() => {
          if (command._tag !== "StandardCommand") return Effect.die("unexpected piped command");
          const line = [command.command, ...command.args].join(" ");
          spawns.push(line);
          Deferred.doneUnsafe(spawned, Effect.void);
          const template = command.args.find((arg) => arg.startsWith("--template="));
          if (template !== undefined) {
            templates.push(NodeFS.readFileSync(template.slice("--template=".length), "utf8"));
          }
          const load = line.includes("item list");
          const stdout = load
            ? (options.items ?? LOADED_ITEMS)
                .map((item) => JSON.stringify(item, null, 2))
                .join("\n")
            : line.includes("item create")
              ? JSON.stringify(createdItem)
              : "";
          return Effect.succeed(
            ChildProcessSpawner.makeHandle({
              pid: ChildProcessSpawner.ProcessId(1),
              exitCode:
                load && options.gate === true
                  ? Deferred.await(release).pipe(Effect.as(ChildProcessSpawner.ExitCode(0)))
                  : Effect.succeed(ChildProcessSpawner.ExitCode(0)),
              isRunning: Effect.succeed(false),
              kill: () => Effect.void,
              unref: Effect.succeed(Effect.void),
              stdin: Sink.drain,
              stdout: Stream.make(encoder.encode(stdout)),
              stderr: Stream.empty,
              all: Stream.empty,
              getInputFd: () => Sink.drain,
              getOutputFd: () => Stream.empty,
            }),
          );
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

const titles = (result: OnePasswordVaultSearchResult) => result.items.map((item) => item.title);

const fileResult = (result: VaultMcpUseResult) =>
  result.action === "file" ? result : assert.fail(`expected a file result, got ${result.action}`);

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

  it.effect("loads every item with one op run at startup when enabled", () =>
    withVault({ settings: { enabled: true } }, ({ vault, spawns }) =>
      Effect.gen(function* () {
        const ready = yield* awaitStatus(vault, "ready");
        assert.strictEqual(ready.itemCount, 2);
        assert.deepStrictEqual(ready.vaults, [
          { id: "vault-private", name: "Private", itemCount: 1 },
          { id: "vault-work", name: "Work", itemCount: 1 },
        ]);
        assert.strictEqual(spawns.length, 1);
        assert.include(spawns[0], "item list");

        const found = yield* vault.search({ query: "OCTO github.com" });
        assert.deepStrictEqual(
          found.items.map((item) => item.id),
          [GITHUB_ID],
        );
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
        const ready = yield* awaitStatus(vault, "ready");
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
          yield* awaitStatus(vault, "ready");
          const { file } = fileResult(
            yield* vault.agentUse(scope, { action: "file", itemId: GITHUB_ID }),
          );
          assert.isTrue(yield* fileSystem.exists(file));

          yield* setVaultSettings({ enabled: false });
          yield* awaitStatus(vault, "disabled");
          assert.isFalse(yield* fileSystem.exists(filesDir));
          assert.strictEqual((yield* vault.search({}).pipe(Effect.flip)).reason, "disabled");

          yield* setVaultSettings({ enabled: true });
          yield* awaitStatus(vault, "idle");
          assert.strictEqual((yield* vault.search({}).pipe(Effect.flip)).reason, "not_loaded");
          assert.strictEqual(spawns.length, 1);
        }),
    ),
  );

  it.effect("reveals values and current one-time codes, but not to agents without access", () =>
    withVault({ settings: { enabled: true, agentAccess: false } }, ({ vault }) =>
      Effect.gen(function* () {
        yield* awaitStatus(vault, "ready");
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
          .agentUse(scope, { action: "otp", itemId: GITHUB_ID })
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
          yield* awaitStatus(vault, "ready");
          assert.deepStrictEqual(
            yield* vault.agentUse(scope, { action: "otp", itemId: GITHUB_ID }),
            { action: "otp", code: "755224", expiresInSeconds: 30, itemTitle: "GitHub" },
          );

          const result = fileResult(
            yield* vault.agentUse(scope, { action: "file", itemId: GITHUB_ID }),
          );
          assert.deepStrictEqual(
            { ...result, file: path.dirname(result.file) },
            {
              action: "file",
              file: filesDir,
              itemTitle: "GitHub",
              fieldLabel: "password",
              expiresInSeconds: 600,
            },
          );
          assert.match(path.basename(result.file), /^[0-9a-f]{32}$/);
          assert.strictEqual((yield* fileSystem.stat(result.file)).mode & 0o777, 0o600);
          assert.strictEqual((yield* fileSystem.stat(filesDir)).mode & 0o777, 0o700);
          assert.strictEqual(yield* fileSystem.readFileString(result.file), GITHUB_PASSWORD);

          yield* TestClock.adjust("599 seconds");
          assert.isTrue(yield* fileSystem.exists(result.file));
          yield* TestClock.adjust("1 second");
          yield* Deferred.await(removal(result.file));
          assert.isFalse(yield* fileSystem.exists(result.file));

          const filled = yield* vault.agentUse(scope, {
            action: "fill",
            itemId: GITHUB_ID,
            locator: "e12",
          });
          assert.deepStrictEqual(filled, {
            action: "fill",
            itemTitle: "GitHub",
            fieldLabel: "password",
          });
          assert.deepStrictEqual(fills[0]?.allowedHosts, ["github.com"]);
          assert.strictEqual(Redacted.value(fills[0]!.value), GITHUB_PASSWORD);
          const noWebsite = yield* vault
            .agentUse(scope, { action: "fill", itemId: AWS_ID, locator: "e12" })
            .pipe(Effect.flip);
          assert.strictEqual(noWebsite.reason, "no_website");
          assert.strictEqual(fills.length, 1);
        }),
    ),
  );

  it.effect("runs no op when the user declines or the card times out", () =>
    withVault(
      { settings: { enabled: true, agentAccess: true }, answers: ["declined", "timed_out"] },
      ({ vault, spawns, asks }) =>
        Effect.gen(function* () {
          yield* awaitStatus(vault, "ready");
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
        yield* awaitStatus(vault, "ready");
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
          yield* awaitStatus(vault, "ready");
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
