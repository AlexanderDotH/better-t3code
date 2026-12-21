// @effect-diagnostics nodeBuiltinImport:off -- the fake `op` reads the template createItem wrote.
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import { assert, describe, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as PlatformError from "effect/PlatformError";
import * as Redacted from "effect/Redacted";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import * as NodeFS from "node:fs";

import { OnePasswordAccount } from "../shared/definition.ts";
import { createItem, editItem, listItems, readItem, readItems, totp } from "./vault.ts";

const encoder = new TextEncoder();
const account = OnePasswordAccount.make("my.1password.com");

interface Invocation {
  readonly command: string;
  readonly args: ReadonlyArray<string>;
  readonly shell: unknown;
  readonly stdin: unknown;
}

type OpResult = {
  readonly stdout?: string;
  readonly stderr?: string;
  readonly code?: number;
  readonly hang?: boolean;
  readonly missing?: boolean;
};

function fakeOp(answer: (invocation: Invocation) => OpResult) {
  const invocations: Array<Invocation> = [];
  const spawned = Deferred.makeUnsafe<void>();
  const layer = Layer.mergeAll(
    Layer.succeed(
      ChildProcessSpawner.ChildProcessSpawner,
      ChildProcessSpawner.make((command) =>
        Effect.suspend(() => {
          if (command._tag !== "StandardCommand") return Effect.die("unexpected piped command");
          const invocation = {
            command: command.command,
            args: command.args.map((word) =>
              typeof word === "string" ? word : Redacted.value(word),
            ),
            shell: command.options.shell,
            stdin: command.options.stdin,
          };
          invocations.push(invocation);
          Deferred.doneUnsafe(spawned, Effect.void);
          const result = answer(invocation);
          if (result.missing) {
            return Effect.fail(
              PlatformError.systemError({
                _tag: "NotFound",
                module: "ChildProcess",
                method: "spawn",
              }),
            );
          }
          const exitCode = result.hang
            ? Effect.never
            : Effect.succeed(ChildProcessSpawner.ExitCode(result.code ?? 0));
          return Effect.succeed(
            ChildProcessSpawner.makeHandle({
              pid: ChildProcessSpawner.ProcessId(1),
              exitCode,
              exitStatus: Effect.map(exitCode, (code) => ({ _tag: "Exited", code })),
              isRunning: Effect.succeed(false),
              kill: () => Effect.void,
              unref: Effect.succeed(Effect.void),
              stdin: Sink.drain,
              stdout: Stream.make(encoder.encode(result.stdout ?? "")),
              stderr: Stream.make(encoder.encode(result.stderr ?? "")),
              all: Stream.empty,
              getInputFd: () => Sink.drain,
              getOutputFd: () => Stream.empty,
            }),
          );
        }),
      ),
    ),
    NodeFileSystem.layer,
  );
  return { layer, invocations, spawned };
}

const SECRETS = {
  password: "hunter2-SECRET-password",
  // Braces, quotes and a backslash inside a string must not end a document early.
  notes: 'call "}{" \\ SECRET-notes',
  otp: "otpauth://totp/Example:alice?secret=JBSWY3DPEHPK3PXP&issuer=Example",
  currentCode: "SECRET-current-code",
  oldPassword: "SECRET-old-password",
  apiKey: "SECRET-api-key",
};

const LOGIN_ID = "kiramv6tpjijkuci7fig4lndta";
const API_ID = "q3ayxlw2pvyd4tbdkk5xcv4kzi";
const vault = { id: "vault000000000000000000001", name: "Private" };

const loginItem = {
  id: LOGIN_ID,
  title: "Example",
  version: 3,
  vault,
  category: "LOGIN",
  updated_at: "2026-11-01T10:00:00Z",
  additional_information: "alice@example.com",
  tags: ["work"],
  urls: [
    { label: "website", href: "https://other.example.com" },
    { label: "website", primary: true, href: "https://example.com/login" },
  ],
  sections: [{ id: "add more", label: "Security" }],
  fields: [
    {
      id: "username",
      type: "STRING",
      purpose: "USERNAME",
      label: "username",
      value: "alice@example.com",
    },
    {
      id: "password",
      type: "CONCEALED",
      purpose: "PASSWORD",
      label: "password",
      value: SECRETS.password,
      password_details: { strength: "FANTASTIC", history: [SECRETS.oldPassword] },
    },
    {
      id: "notesPlain",
      type: "STRING",
      purpose: "NOTES",
      label: "notesPlain",
      value: SECRETS.notes,
    },
    {
      id: "TOTP_abc",
      section: { id: "add more", label: "Security" },
      type: "OTP",
      label: "one-time password",
      value: SECRETS.otp,
      totp: SECRETS.currentCode,
    },
    { id: "pin", type: "CONCEALED", label: "pin", value: "" },
  ],
};

const apiItem = {
  id: API_ID,
  title: "API",
  vault,
  category: "API_CREDENTIAL",
  fields: [{ id: "credential", type: "CONCEALED", label: "credential", value: SECRETS.apiKey }],
};

// What `op item list` reports: no fields, and a login's username as `additional_information`.
const listing = [
  {
    id: LOGIN_ID,
    title: "Example",
    version: 3,
    vault,
    category: "LOGIN",
    updated_at: "2026-11-01T10:00:00Z",
    additional_information: "alice@example.com",
    tags: ["work"],
    urls: loginItem.urls,
  },
  { title: "No id" },
  {
    id: API_ID,
    title: "API",
    vault,
    category: "API_CREDENTIAL",
    additional_information: "credential",
  },
];

const OUTPUT_FORMATS = [
  {
    format: "concatenated objects",
    stdout: listing.map((item) => JSON.stringify(item, null, 2)).join("\n"),
  },
  { format: "one array", stdout: JSON.stringify(listing, null, 2) },
  { format: "NDJSON", stdout: `${listing.map((item) => JSON.stringify(item)).join("\n")}\n` },
];

describe("listItems", () => {
  it.effect.each(OUTPUT_FORMATS)("lists every item without a field as $format", ({ stdout }) => {
    const op = fakeOp(() => ({ stdout }));
    return Effect.gen(function* () {
      const listed = yield* listItems({});

      assert.deepStrictEqual(
        op.invocations.map((invocation) => invocation.args),
        [["--cache=false", "item", "list", "--format=json"]],
      );
      assert.deepStrictEqual(listed, [
        {
          id: LOGIN_ID,
          title: "Example",
          vaultId: vault.id,
          vaultName: "Private",
          category: "LOGIN",
          username: "alice@example.com",
          urls: ["https://example.com/login", "https://other.example.com"],
          tags: ["work"],
          updatedAt: "2026-11-01T10:00:00Z",
        },
        {
          id: API_ID,
          title: "API",
          vaultId: vault.id,
          vaultName: "Private",
          category: "API_CREDENTIAL",
          urls: [],
          tags: [],
        },
      ]);
    }).pipe(Effect.provide(op.layer));
  });

  it.effect("passes the account", () => {
    const op = fakeOp(() => ({ stdout: "[]" }));
    return Effect.gen(function* () {
      assert.deepStrictEqual(yield* listItems({ account }), []);
      assert.deepStrictEqual(op.invocations[0]?.args, [
        "--cache=false",
        "item",
        "list",
        "--format=json",
        "--account=my.1password.com",
      ]);
    }).pipe(Effect.provide(op.layer));
  });

  const FAILURES: ReadonlyArray<{
    readonly name: string;
    readonly result: OpResult;
    readonly reason: string;
  }> = [
    {
      name: "a missing CLI",
      result: { code: 127, stderr: "sh: op: command not found\n" },
      reason: "cli_missing",
    },
    {
      name: "a dismissed prompt",
      result: {
        code: 1,
        stderr: "[ERROR] 2026/11/30 authorization prompt dismissed, please try again",
      },
      reason: "not_authorized",
    },
    {
      name: "an unknown failure",
      result: { code: 1, stderr: "[ERROR] something broke" },
      reason: "failed",
    },
    // JSON.parse would quote the input in its message.
    {
      name: "invalid JSON",
      result: { stdout: `{"value": "${SECRETS.password}", }` },
      reason: "parse_failed",
    },
  ];

  it.effect.each(FAILURES)("reports $name as $reason without CLI output", ({ result, reason }) => {
    const op = fakeOp(() => result);
    return Effect.gen(function* () {
      const error = yield* listItems({}).pipe(Effect.flip);

      assert.strictEqual(error.reason, reason);
      assert.strictEqual(error.stage, "load");
      assert.isUndefined(error.cause);
      const rendered = `${String(error)} ${JSON.stringify(error)}`;
      for (const text of [result.stderr, result.stdout]) {
        if (text) assert.notInclude(rendered, text.trim());
      }
      assert.notInclude(rendered, SECRETS.password);
    }).pipe(Effect.provide(op.layer));
  });

  it.effect("times out a hung list", () => {
    const op = fakeOp(() => ({ hang: true }));
    return Effect.gen(function* () {
      const listing = yield* listItems({}).pipe(Effect.flip, Effect.forkChild);
      yield* Deferred.await(op.spawned);
      yield* TestClock.adjust("3 minutes");

      const error = yield* Fiber.join(listing);
      assert.strictEqual(error.reason, "timed_out");
      assert.strictEqual(op.invocations.length, 1);
    }).pipe(Effect.provide(op.layer));
  });
});

describe("readItems", () => {
  const items = [LOGIN_ID, API_ID].map((id) => ({ id, vaultId: vault.id }));
  it.live("gives a POSIX child a real pipe for batch input", () =>
    Effect.gen(function* () {
      if (yield* HostProcess.isWindows) return;
      const real = yield* ChildProcessSpawner.ChildProcessSpawner;
      const node = yield* HostProcess.ExecutablePath;
      const probe = ChildProcessSpawner.make((command) => {
        if (command._tag !== "StandardCommand") return Effect.die("unexpected pipeline");
        const argv = [command.command, ...command.args];
        const index = argv.indexOf("op");
        assert.isAtLeast(index, 0);
        // Substitute a probe for the CLI. It echoes only the test identifiers, and refuses sockets.
        argv.splice(
          index,
          1,
          node,
          "-e",
          `
          const fs = require("node:fs");
          if (!fs.fstatSync(0).isFIFO()) process.exit(42);
          fs.writeFileSync(1, fs.readFileSync(0));
        `,
          "--",
        );
        return real.spawn(ChildProcess.make(String(argv[0]), argv.slice(1), command.options));
      });
      const result = yield* readItems({ account, items }).pipe(
        Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, probe),
      );
      assert.deepStrictEqual(
        result.map((item) => item.summary.id),
        [LOGIN_ID, API_ID],
      );
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect.each(
    [
      [loginItem],
      [loginItem, loginItem],
      [loginItem, { ...apiItem, id: "n".repeat(26) }],
      [loginItem, { ...apiItem, vault: { id: "other" } }],
      [loginItem, apiItem, apiItem],
    ].map((response) => ({ response })),
  )("rejects partial, duplicate or unrequested results", ({ response }) => {
    const op = fakeOp(() => ({ stdout: JSON.stringify(response) }));
    return Effect.gen(function* () {
      const error = yield* readItems({ account, items }).pipe(Effect.flip);
      assert.strictEqual(error.reason, "parse_failed");
      assert.notInclude(JSON.stringify(error), SECRETS.password);
      assert.strictEqual(op.invocations.length, 1);
    }).pipe(Effect.provide(op.layer));
  });

  it.effect(
    "sends only requested identifiers on stdin, including each vault and the selected account",
    () => {
      const op = fakeOp(() => ({ stdout: JSON.stringify([apiItem, loginItem]) }));
      return Effect.gen(function* () {
        const result = yield* readItems({ account, items });
        assert.strictEqual(result.length, 2);
        assert.strictEqual(op.invocations.length, 1);
        const invocation = op.invocations[0]!;
        assert.deepStrictEqual(invocation.args.slice(invocation.args.indexOf("--cache=false")), [
          "--cache=false",
          "item",
          "get",
          "-",
          "--format=json",
          "--reveal",
          "--account=my.1password.com",
        ]);
        const input = invocation.stdin as Stream.Stream<Uint8Array>;
        const bytes = Buffer.concat(yield* Stream.runCollect(input));
        assert.deepStrictEqual(
          JSON.parse(bytes.toString()),
          items.map(({ id, vaultId }) => ({ id, vault: { id: vaultId } })),
        );
      }).pipe(Effect.provide(op.layer));
    },
  );
});

describe("readItem", () => {
  it.effect("reads one item with its values and keeps them out of the summary", () => {
    const op = fakeOp(({ args }) => ({
      stdout: JSON.stringify(args.includes(API_ID) ? apiItem : loginItem),
    }));
    return Effect.gen(function* () {
      const login = yield* readItem({ account, itemId: LOGIN_ID });

      assert.deepStrictEqual(op.invocations[0]?.args, [
        "--cache=false",
        "item",
        "get",
        LOGIN_ID,
        "--format=json",
        "--reveal",
        "--account=my.1password.com",
      ]);
      assert.deepStrictEqual(login.summary, {
        id: LOGIN_ID,
        title: "Example",
        vaultId: vault.id,
        vaultName: "Private",
        category: "LOGIN",
        username: "alice@example.com",
        urls: ["https://example.com/login", "https://other.example.com"],
        tags: ["work"],
        fields: [
          { id: "username", label: "username", type: "STRING", purpose: "USERNAME" },
          { id: "password", label: "password", type: "CONCEALED", purpose: "PASSWORD" },
          { id: "notesPlain", label: "notesPlain", type: "STRING", purpose: "NOTES" },
          { id: "TOTP_abc", label: "one-time password", type: "OTP", section: "Security" },
        ],
        hasPassword: true,
        hasOtp: true,
        updatedAt: "2026-11-01T10:00:00Z",
      });
      assert.deepStrictEqual(login.secrets, [
        { fieldId: "password", value: SECRETS.password },
        { fieldId: "notesPlain", value: SECRETS.notes },
        { fieldId: "TOTP_abc", value: SECRETS.otp },
      ]);

      const api = yield* readItem({ itemId: API_ID });
      assert.deepStrictEqual(api.secrets, [{ fieldId: "credential", value: SECRETS.apiKey }]);
      assert.isTrue(api.summary.hasPassword);

      const summaries = JSON.stringify([login.summary, api.summary]);
      for (const secret of Object.values(SECRETS)) assert.notInclude(summaries, secret);
    }).pipe(Effect.provide(op.layer));
  });

  const USERNAME_SOURCES: ReadonlyArray<{
    readonly name: string;
    readonly fields: ReadonlyArray<Record<string, string>>;
    readonly username: string | undefined;
    readonly sealed: ReadonlyArray<string>;
  }> = [
    {
      name: "a plain username field when none is marked",
      fields: [
        { id: "username", type: "STRING", label: "username", value: "deploy" },
        { id: "credential", type: "CONCEALED", label: "credential", value: SECRETS.apiKey },
      ],
      username: "deploy",
      sealed: ["credential"],
    },
    {
      name: "the marked field over a plain username field",
      fields: [
        { id: "username", type: "STRING", label: "username", value: "plain" },
        { id: "login", type: "STRING", purpose: "USERNAME", label: "login", value: "marked" },
      ],
      username: "marked",
      sealed: ["username"],
    },
    {
      name: "no concealed or differently named field",
      fields: [
        { id: "username", type: "CONCEALED", label: "username", value: "concealed" },
        { id: "email", type: "STRING", label: "username", value: "alice@example.com" },
      ],
      username: undefined,
      sealed: ["username", "email"],
    },
  ];

  it.effect.each(USERNAME_SOURCES)(
    "takes the username from $name",
    ({ fields, username, sealed }) => {
      const op = fakeOp(() => ({ stdout: JSON.stringify({ ...apiItem, fields }) }));
      return Effect.gen(function* () {
        const item = yield* readItem({ itemId: API_ID });

        assert.strictEqual(item.summary.username, username);
        assert.deepStrictEqual(
          item.secrets.map((secret) => secret.fieldId),
          sealed,
        );
      }).pipe(Effect.provide(op.layer));
    },
  );

  it.effect("keeps a Secure Note body out of metadata even when it arrives outside fields", () => {
    const op = fakeOp(() => ({
      stdout: JSON.stringify({ id: API_ID, category: "SECURE_NOTE", notesPlain: SECRETS.notes }),
    }));
    return Effect.gen(function* () {
      const item = yield* readItem({ itemId: API_ID });
      assert.deepStrictEqual(item.secrets, [{ fieldId: "notesPlain", value: SECRETS.notes }]);
      assert.strictEqual(item.summary.fields[0]?.purpose, "NOTES");
      assert.notInclude(JSON.stringify(item.summary), SECRETS.notes);
    }).pipe(Effect.provide(op.layer));
  });

  it.effect("seals an SSH key's OpenSSH form without listing it as a field", () => {
    const sshItem = {
      id: API_ID,
      title: "Deploy key",
      vault,
      category: "SSH_KEY",
      fields: [
        {
          id: "private_key",
          type: "SSHKEY",
          label: "private key",
          value: "FAKE-PKCS8-SECRET",
          ssh_formats: {
            openssh: { reference: "op://Private/Deploy key/private key", value: "FAKE-SSH-SECRET" },
          },
        },
        { id: "public_key", type: "STRING", label: "public key", value: "ssh-ed25519 FAKE" },
      ],
    };
    const op = fakeOp(() => ({ stdout: JSON.stringify(sshItem) }));
    return Effect.gen(function* () {
      const item = yield* readItem({ itemId: API_ID });

      assert.deepStrictEqual(item.secrets, [
        { fieldId: "private_key", value: "FAKE-PKCS8-SECRET" },
        { fieldId: "private_key?ssh-format=openssh", value: "FAKE-SSH-SECRET" },
        { fieldId: "public_key", value: "ssh-ed25519 FAKE" },
      ]);
      assert.deepStrictEqual(
        item.summary.fields.map((field) => field.id),
        ["private_key", "public_key"],
      );
      assert.isFalse(item.summary.hasPassword);
      assert.isUndefined(item.summary.username);
    }).pipe(Effect.provide(op.layer));
  });

  it.effect.each(["--vault=Shared", "-x", `${LOGIN_ID}x`, LOGIN_ID.toUpperCase()])(
    "rejects the item id %s without running op",
    (itemId) => {
      const op = fakeOp(() => ({ stdout: JSON.stringify(loginItem) }));
      return Effect.gen(function* () {
        const error = yield* readItem({ itemId }).pipe(Effect.flip);
        assert.strictEqual(error.stage, "get");
        assert.strictEqual(op.invocations.length, 0);
      }).pipe(Effect.provide(op.layer));
    },
  );
});

const fieldlessLogin = { id: LOGIN_ID, title: "Example", vault, category: "LOGIN", fields: [] };

describe("createItem", () => {
  it.effect("hands a given password to op only through an owner-only template", () => {
    const templates: Array<{ readonly path: string; readonly content: string; mode: number }> = [];
    const op = fakeOp(({ args }) => {
      const path = args.find((arg) => arg.startsWith("--template="))?.slice("--template=".length);
      if (path !== undefined) {
        templates.push({
          path,
          content: NodeFS.readFileSync(path, "utf8"),
          mode: NodeFS.statSync(path).mode & 0o777,
        });
      }
      return { stdout: JSON.stringify(loginItem) };
    });
    return Effect.gen(function* () {
      const item = yield* createItem({
        account,
        vault: "Private",
        category: "login",
        title: "Example",
        username: "alice@example.com",
        url: "https://example.com/login",
        tags: ["work", "dev"],
        password: { kind: "value", value: Redacted.make(SECRETS.password) },
      });

      const template = templates[0]!;
      assert.deepStrictEqual(op.invocations[0]?.args, [
        "--cache=false",
        "item",
        "create",
        `--template=${template.path}`,
        "--title=Example",
        "--vault=Private",
        "--url=https://example.com/login",
        "--tags=work,dev",
        "username=alice@example.com",
        "--format=json",
        "--reveal",
        "--account=my.1password.com",
      ]);
      assert.notInclude(op.invocations[0]?.args.join(" "), SECRETS.password);
      assert.strictEqual(template.mode, 0o600);
      const fields = (JSON.parse(template.content) as { fields: Array<Record<string, string>> })
        .fields;
      assert.deepInclude(fields, {
        id: "password",
        type: "CONCEALED",
        purpose: "PASSWORD",
        label: "password",
        value: SECRETS.password,
      });
      assert.isFalse(NodeFS.existsSync(template.path));
      assert.strictEqual(item.summary.id, LOGIN_ID);
      assert.deepInclude(item.secrets, { fieldId: "password", value: SECRETS.password });
    }).pipe(Effect.provide(op.layer));
  });

  it.effect("lets op generate the password from a recipe", () => {
    const op = fakeOp(() => ({ stdout: JSON.stringify(loginItem) }));
    return Effect.gen(function* () {
      yield* createItem({
        category: "password",
        title: "Example",
        username: "ignored for a Password item",
        password: { kind: "generate", recipe: { length: 20, symbols: false } },
      });

      assert.deepStrictEqual(op.invocations[0]?.args, [
        "--cache=false",
        "item",
        "create",
        "--category=Password",
        "--title=Example",
        "--generate-password=letters,digits,20",
        "--format=json",
        "--reveal",
      ]);
    }).pipe(Effect.provide(op.layer));
  });

  it.effect("reads the item back when the create output lacks the password", () => {
    const op = fakeOp(({ args }) => ({
      stdout: JSON.stringify(args.includes("create") ? fieldlessLogin : loginItem),
    }));
    return Effect.gen(function* () {
      const item = yield* createItem({
        account,
        category: "login",
        title: "Example",
        password: { kind: "generate", recipe: {} },
      });

      assert.deepStrictEqual(op.invocations[1]?.args, [
        "--cache=false",
        "item",
        "get",
        LOGIN_ID,
        "--format=json",
        "--reveal",
        "--account=my.1password.com",
      ]);
      assert.isTrue(item.summary.hasPassword);
      assert.deepInclude(item.secrets, { fieldId: "password", value: SECRETS.password });
    }).pipe(Effect.provide(op.layer));
  });

  it.effect("reports a CLI that cannot be spawned as missing", () => {
    const op = fakeOp(() => ({ missing: true }));
    return Effect.gen(function* () {
      const error = yield* createItem({ category: "login", title: "Example" }).pipe(Effect.flip);
      assert.strictEqual(error.reason, "cli_missing");
      assert.strictEqual(error.stage, "create");
    }).pipe(Effect.provide(op.layer));
  });
});

describe("editItem", () => {
  it.effect("edits with arguments only", () => {
    const op = fakeOp(() => ({ stdout: JSON.stringify(loginItem) }));
    return Effect.gen(function* () {
      const item = yield* editItem({
        account,
        itemId: LOGIN_ID,
        title: "Renamed",
        url: "https://example.com",
        tags: [],
        generatePassword: {},
        username: "bob",
      });

      assert.deepStrictEqual(op.invocations[0]?.args, [
        "--cache=false",
        "item",
        "edit",
        LOGIN_ID,
        "--title=Renamed",
        "--url=https://example.com",
        "--tags=",
        "--generate-password=letters,digits,symbols,32",
        "username=bob",
        "--format=json",
        "--reveal",
        "--account=my.1password.com",
      ]);
      assert.strictEqual(op.invocations.length, 1);
      assert.strictEqual(item.summary.id, LOGIN_ID);
    }).pipe(Effect.provide(op.layer));
  });

  it.effect.each(["--vault=Shared", "-x", "Example", `${LOGIN_ID}x`, LOGIN_ID.toUpperCase()])(
    "rejects the item id %s without running op",
    (itemId) => {
      const op = fakeOp(() => ({ stdout: JSON.stringify(loginItem) }));
      return Effect.gen(function* () {
        const error = yield* editItem({ itemId, title: "Renamed" }).pipe(Effect.flip);
        assert.strictEqual(error.stage, "edit");
        assert.strictEqual(op.invocations.length, 0);
      }).pipe(Effect.provide(op.layer));
    },
  );
});

describe("totp", () => {
  // RFC 6238 appendix B: the ASCII seed "1234567890" repeated to 20, 32 and 64 bytes.
  const SHA1_SEED = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
  const SHA256_SEED = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZA";
  const SHA512_SEED =
    "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNA";
  const VECTORS: ReadonlyArray<readonly [number, string, string, string]> = [
    [59, "94287082", "46119246", "90693936"],
    [1111111109, "07081804", "68084774", "25091201"],
    [1111111111, "14050471", "67062674", "99943326"],
    [1234567890, "89005924", "91819424", "93441116"],
    [2000000000, "69279037", "90698825", "38618901"],
    [20000000000, "65353130", "77737706", "47863826"],
  ];

  it("matches the RFC 6238 test vectors", () => {
    for (const [seconds, sha1, sha256, sha512] of VECTORS) {
      const at = seconds * 1000;
      assert.strictEqual(totp(`otpauth://totp/RFC?secret=${SHA1_SEED}&digits=8`, at)?.code, sha1);
      assert.strictEqual(
        totp(`otpauth://totp/RFC?secret=${SHA256_SEED}&digits=8&algorithm=SHA256`, at)?.code,
        sha256,
      );
      assert.strictEqual(
        totp(`otpauth://totp/RFC?secret=${SHA512_SEED}&digits=8&algorithm=sha512`, at)?.code,
        sha512,
      );
    }
  });

  it("reads a bare seed with default parameters", () => {
    assert.deepStrictEqual(totp(` ${SHA1_SEED.toLowerCase().replace(/(.{4})/g, "$1 ")} `, 59_000), {
      code: "287082",
      periodSeconds: 30,
      expiresInSeconds: 1,
    });
  });

  it("reads the period from an otpauth URI", () => {
    assert.deepStrictEqual(
      totp(`otpauth://totp/Example:alice?issuer=Example&secret=${SHA1_SEED}&period=60`, 59_000),
      { code: totp(SHA1_SEED, 0)!.code, periodSeconds: 60, expiresInSeconds: 1 },
    );
  });

  it("rejects anything that is not a TOTP secret", () => {
    for (const otp of [
      "",
      "not base32!",
      `otpauth://hotp/Example?secret=${SHA1_SEED}&counter=1`,
      "otpauth://totp/Example",
      `otpauth://totp/Example?secret=${SHA1_SEED}&digits=5`,
      `otpauth://totp/Example?secret=${SHA1_SEED}&algorithm=MD5`,
      `otpauth://totp/Example?secret=${SHA1_SEED}&period=0`,
    ]) {
      assert.isUndefined(totp(otp, 59_000), otp);
    }
  });
});
