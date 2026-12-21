// Lists, reads and writes 1Password items for the server's vault cache. Item
// values pass through here in plaintext; none may reach a log line, span, error or argv. CLI
// output never leaves this module except as parsed items, and stderr only decides the failure
// reason.
import {
  OnePasswordAccount,
  OnePasswordCliFailureReason,
  type OnePasswordItem,
  type OnePasswordItemField,
  type OnePasswordItemSummary,
  type VaultMcpPasswordRecipe,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { resolveSpawnCommand } from "@t3tools/shared/shell";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- Effect's Crypto has no createHmac.
import * as NodeCrypto from "node:crypto";

import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as PlatformError from "effect/PlatformError";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

const ONE_PASSWORD_BINARY = "op";
const LOAD_TIMEOUT = Duration.minutes(3);
const READ_TIMEOUT = Duration.minutes(2);
const WRITE_TIMEOUT = Duration.minutes(2);
const STDERR_LIMIT_BYTES = 64 * 1024;
const ITEM_ID_PATTERN = /^[a-z0-9]{26}$/;

const CLI_FAILURE_MESSAGES = {
  cli_missing: "The 1Password CLI (op) is not installed or not on PATH.",
  not_authorized: "1Password did not authorize the CLI.",
  timed_out: "1Password did not answer in time.",
  parse_failed: "1Password returned output that could not be read.",
  failed: "The 1Password CLI failed.",
} satisfies Record<OnePasswordCliFailureReason, string>;

export class OnePasswordCliError extends Schema.TaggedError<OnePasswordCliError>()(
  "OnePasswordCliError",
  {
    reason: OnePasswordCliFailureReason,
    stage: Schema.Literals(["load", "create", "edit", "get"]),
    exitCode: Schema.optionalKey(Schema.Number),
    cause: Schema.optionalKey(Schema.Defect()),
  },
) {
  override get message(): string {
    return CLI_FAILURE_MESSAGES[this.reason];
  }
}

type Stage = OnePasswordCliError["stage"];

export interface ParsedOnePasswordItem {
  readonly summary: OnePasswordItem;
  /**
   * Plaintext values of every field in summary.fields except the one summary.username came from,
   * plus `<fieldId>?ssh-format=openssh` for SSH keys. Callers seal them immediately.
   */
  readonly secrets: ReadonlyArray<{ readonly fieldId: string; readonly value: string }>;
}

const OPEN_BRACE = 0x7b;
const CLOSE_BRACE = 0x7d;
const OPEN_BRACKET = 0x5b;
const CLOSE_BRACKET = 0x5d;
const QUOTE = 0x22;
const BACKSLASH = 0x5c;

const isJsonWhitespace = (byte: number) =>
  byte === 0x20 || byte === 0x09 || byte === 0x0a || byte === 0x0d;

// JSON.parse errors quote the input, which holds secrets, so they must never escape.
const invalidJson = () => new SyntaxError("1Password output is not a sequence of JSON values.");

const endOfJsonValue = (bytes: Uint8Array, start: number): number | undefined => {
  let depth = 0;
  let inString = false;
  for (let index = start; index < bytes.length; index++) {
    const byte = bytes[index]!;
    if (inString) {
      if (byte === BACKSLASH) index++;
      else if (byte === QUOTE) inString = false;
    } else if (byte === QUOTE) {
      inString = true;
    } else if (byte === OPEN_BRACE || byte === OPEN_BRACKET) {
      depth++;
    } else if (byte === CLOSE_BRACE || byte === CLOSE_BRACKET) {
      depth--;
      if (depth === 0) return index + 1;
    }
  }
  return undefined;
};

const parseJsonText = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    throw invalidJson();
  }
};

/**
 * Top-level JSON values in `bytes`: one array (flattened), concatenated objects or NDJSON.
 * Throws a `SyntaxError` with a fixed message, never a snippet of the input, when `bytes` holds
 * anything else.
 */
function splitJsonDocuments(bytes: Uint8Array): ReadonlyArray<unknown> {
  const decoder = new TextDecoder();
  const values: Array<unknown> = [];
  let index = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0;
  while (index < bytes.length) {
    const byte = bytes[index]!;
    if (isJsonWhitespace(byte)) {
      index++;
      continue;
    }
    if (byte !== OPEN_BRACE && byte !== OPEN_BRACKET) throw invalidJson();
    const end = endOfJsonValue(bytes, index);
    if (end === undefined) throw invalidJson();
    const value = parseJsonText(decoder.decode(bytes.subarray(index, end)));
    if (Array.isArray(value)) {
      for (const element of value) values.push(element);
    } else {
      values.push(value);
    }
    index = end;
  }
  return values;
}

const asRecord = (value: unknown): Readonly<Record<string, unknown>> | undefined =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : undefined;

const asString = (value: unknown): string | undefined =>
  typeof value === "string" ? value : undefined;

const nonEmptyString = (value: unknown): string | undefined => {
  const text = asString(value)?.trim();
  return text === undefined || text.length === 0 ? undefined : text;
};

const parseUrls = (value: unknown): ReadonlyArray<string> => {
  if (!Array.isArray(value)) return [];
  const primary: Array<string> = [];
  const others: Array<string> = [];
  for (const entry of value) {
    const url = asRecord(entry);
    const href = nonEmptyString(url?.href);
    if (href !== undefined) (url?.primary === true ? primary : others).push(href);
  }
  return [...primary, ...others];
};

/** What `op item list` and `op item get` both report for an item, except the username. */
const itemBase = (item: Readonly<Record<string, unknown>>, id: string) => {
  const vault = asRecord(item.vault);
  const updatedAt = nonEmptyString(item.updated_at);
  return {
    id,
    title: asString(item.title) ?? "",
    vaultId: asString(vault?.id) ?? "",
    vaultName: asString(vault?.name) ?? "",
    category: asString(item.category) ?? "",
    urls: parseUrls(item.urls),
    tags: Array.isArray(item.tags)
      ? item.tags.filter((tag): tag is string => typeof tag === "string")
      : [],
    ...(updatedAt === undefined ? {} : { updatedAt }),
  };
};

/** One `op item list --format json` entry, which carries no field; `undefined` when it has no id. */
function parseListedItem(json: unknown): OnePasswordItemSummary | undefined {
  const item = asRecord(json);
  const id = nonEmptyString(item?.id);
  if (item === undefined || id === undefined) return undefined;
  // `additional_information` is a login's username; other categories keep other text there.
  const username =
    asString(item.category)?.toUpperCase() === "LOGIN"
      ? nonEmptyString(item.additional_information)
      : undefined;
  return { ...itemBase(item, id), ...(username === undefined ? {} : { username }) };
}

/** `op item get --format json` output for one item; `undefined` when it has no id. */
function parseItem(json: unknown): ParsedOnePasswordItem | undefined {
  const item = asRecord(json);
  const id = nonEmptyString(item?.id);
  if (item === undefined || id === undefined) return undefined;
  const fields: Array<OnePasswordItemField> = [];
  const values: Array<{ readonly fieldId: string; readonly value: string }> = [];
  const seen = new Set<string>();
  let markedUsernameId: string | undefined;
  let hasPlainUsername = false;
  let hasPassword = false;
  let hasOtp = false;
  // Only id, label, type, purpose, section, value and an SSH key's OpenSSH form are read: `totp`
  // (the current code) and `password_details.history` (old passwords) never enter the result.
  for (const entry of Array.isArray(item.fields) ? item.fields : []) {
    const field = asRecord(entry);
    const fieldId =
      nonEmptyString(field?.id) ??
      (asString(field?.purpose)?.toUpperCase() === "NOTES" ? "notesPlain" : undefined);
    const value = asString(field?.value);
    // A repeated id could not address its value, so the first one wins.
    if (field === undefined || fieldId === undefined || !value || seen.has(fieldId)) continue;
    seen.add(fieldId);
    const type = nonEmptyString(field.type) ?? "STRING";
    const purpose = nonEmptyString(field.purpose);
    const section = nonEmptyString(asRecord(field.section)?.label);
    fields.push({
      id: fieldId,
      label: nonEmptyString(field.label) ?? fieldId,
      type,
      ...(purpose === undefined ? {} : { purpose }),
      ...(section === undefined ? {} : { section }),
    });
    values.push({ fieldId, value });
    // Sealed for `?ssh-format=openssh` references, but never listed as a field.
    const openssh = asString(asRecord(asRecord(field.ssh_formats)?.openssh)?.value);
    if (openssh) values.push({ fieldId: `${fieldId}?ssh-format=openssh`, value: openssh });
    const upperType = type.toUpperCase();
    const upperPurpose = purpose?.toUpperCase();
    if (upperPurpose === "USERNAME") markedUsernameId ??= fieldId;
    if (upperType === "STRING" && fieldId === "username") hasPlainUsername = true;
    if (
      upperPurpose === "PASSWORD" ||
      (upperType === "CONCEALED" && (fieldId === "password" || fieldId === "credential"))
    ) {
      hasPassword = true;
    }
    if (upperType === "OTP") hasOtp = true;
  }
  const note = asString(item.notesPlain) ?? asString(item.notes);
  if (
    item.category === "SECURE_NOTE" &&
    note &&
    !seen.has("notesPlain") &&
    !fields.some((field) => field.purpose?.toUpperCase() === "NOTES")
  ) {
    fields.push({ id: "notesPlain", label: "notesPlain", type: "STRING", purpose: "NOTES" });
    values.push({ fieldId: "notesPlain", value: note });
  }
  // API credentials, servers and similar items mark no field as the username and keep it in a
  // plain `username` field. Nothing else is read as one, so every other value stays sealed.
  const usernameFieldId = markedUsernameId ?? (hasPlainUsername ? "username" : undefined);
  const username = values.find((entry) => entry.fieldId === usernameFieldId)?.value;
  return {
    summary: {
      ...itemBase(item, id),
      ...(username === undefined ? {} : { username }),
      fields,
      hasPassword,
      hasOtp,
    },
    secrets: values.filter((entry) => entry.fieldId !== usernameFieldId),
  };
}

const firstItem = (bytes: Uint8Array): ParsedOnePasswordItem | undefined => {
  let documents: ReadonlyArray<unknown>;
  try {
    documents = splitJsonDocuments(bytes);
  } catch {
    return undefined;
  }
  return parseItem(documents[0]);
};

const isCliMissing = (exitCode: number, stderr: string) =>
  exitCode === 127 ||
  exitCode === 9009 ||
  /\bop: (?:command )?not found|command not found: op\b|'op' is not recognized/i.test(stderr);

const NOT_AUTHORIZED_PATTERNS = [
  /\bsign(?:ed)?[ -]?in\b/i,
  /\bauthori[sz]/i,
  /\bauthenticat/i,
  /\blocked\b/i,
  /\bdismissed\b/i,
  /\bdenied\b/i,
  /\bno accounts? configured\b/i,
  /\bsession (?:has )?expired\b/i,
];

const classifyFailure = (exitCode: number, stderr: string): OnePasswordCliFailureReason => {
  if (isCliMissing(exitCode, stderr)) return "cli_missing";
  if (NOT_AUTHORIZED_PATTERNS.some((pattern) => pattern.test(stderr))) return "not_authorized";
  return "failed";
};

const cliFailure = (stage: Stage, exitCode: number, stderr: string) =>
  new OnePasswordCliError({ reason: classifyFailure(exitCode, stderr), stage, exitCode });

const isAccount = Schema.is(OnePasswordAccount);

/** The account reaches a shell line, so it is checked again whatever its type says. */
const accountArgs = (account: OnePasswordAccount | undefined, stage: Stage) =>
  account === undefined
    ? Effect.succeed([])
    : isAccount(account)
      ? Effect.succeed([`--account=${account}`])
      : Effect.fail(new OnePasswordCliError({ reason: "failed", stage }));

const collectStderr = (stream: Stream.Stream<Uint8Array, PlatformError.PlatformError>) =>
  Effect.suspend(() => {
    const head = new Uint8Array(STDERR_LIMIT_BYTES);
    let length = 0;
    return Stream.runForEach(stream, (chunk) =>
      Effect.sync(() => {
        const take = Math.min(chunk.byteLength, head.length - length);
        if (take <= 0) return;
        head.set(chunk.subarray(0, take), length);
        length += take;
      }),
    ).pipe(Effect.map(() => new TextDecoder().decode(head.subarray(0, length))));
  });

/**
 * Runs one command and holds its stdout until the caller's scope closes, which zeroes it.
 * Closing the inner scope on timeout kills the process group, so a hung pipeline dies with it.
 */
const runCli = Effect.fn("OnePasswordVaultCli.run")(function* (
  stage: Stage,
  command: ChildProcess.Command,
  timeout: Duration.Input,
) {
  const chunks: Array<Uint8Array> = [];
  let stdout = new Uint8Array(0);
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      for (const chunk of chunks) chunk.fill(0);
      stdout.fill(0);
    }),
  );
  const { exitCode, stderr } = yield* Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const child = yield* spawner.spawn(command);
    const [, stderr, exitCode] = yield* Effect.all(
      [
        Stream.runForEach(child.stdout, (chunk) => Effect.sync(() => chunks.push(chunk))),
        collectStderr(child.stderr),
        child.exitCode,
      ],
      { concurrency: "unbounded" },
    );
    return { exitCode: Number(exitCode), stderr };
  }).pipe(
    Effect.scoped,
    Effect.mapError(
      (cause) =>
        new OnePasswordCliError({
          reason: cause.reason._tag === "NotFound" ? "cli_missing" : "failed",
          stage,
          cause,
        }),
    ),
    Effect.timeoutOrElse({
      duration: timeout,
      orElse: () => Effect.fail(new OnePasswordCliError({ reason: "timed_out", stage })),
    }),
  );
  stdout = Buffer.concat(chunks);
  for (const chunk of chunks) chunk.fill(0);
  chunks.length = 0;
  yield* Effect.annotateCurrentSpan({ "one_password.stage": stage, "process.exit_code": exitCode });
  return { exitCode, stderr, stdout };
});

// `--cache=false` skips the `op daemon`, which hangs on prompts a background server cannot show.
const opCommand = Effect.fnUntraced(function* (args: ReadonlyArray<string>, input?: string) {
  const spawnCommand = yield* resolveSpawnCommand(ONE_PASSWORD_BINARY, ["--cache=false", ...args]);
  const stdin = input === undefined ? "ignore" : Stream.encodeText(Stream.make(input));
  // Node's POSIX stdin is a socket. Without a real pipe, 1Password looks for an item named "-".
  // Only the fixed script is shell code. All arguments remain separate and the ids stay on stdin.
  if (input !== undefined && !(yield* HostProcess.isWindows)) {
    return ChildProcess.make(
      "/bin/sh",
      ["-c", '/bin/cat | exec "$@"', "t3-vault", spawnCommand.command, ...spawnCommand.args],
      { stdin },
    );
  }
  return ChildProcess.make(spawnCommand.command, spawnCommand.args, {
    shell: spawnCommand.shell,
    stdin,
  });
});

const logFailure = (error: OnePasswordCliError) =>
  Effect.logWarning("1Password CLI failed", {
    stage: error.stage,
    reason: error.reason,
    exitCode: error.exitCode,
  });

interface ListItemsInput {
  readonly account?: OnePasswordAccount | undefined;
  readonly timeout?: Duration.Input;
}

/** Every item's title, vault, category, websites and tags; `op item list` reads no value. */
export const listItems = Effect.fn("OnePasswordVaultCli.listItems")(
  function* (input: ListItemsInput) {
    const account = yield* accountArgs(input.account, "load");
    const run = yield* runCli(
      "load",
      yield* opCommand(["item", "list", "--format=json", ...account]),
      input.timeout ?? LOAD_TIMEOUT,
    );
    if (run.exitCode !== 0) return yield* cliFailure("load", run.exitCode, run.stderr);
    const documents = yield* Effect.try({
      try: () => splitJsonDocuments(run.stdout),
      catch: () => new OnePasswordCliError({ reason: "parse_failed", stage: "load" }),
    });
    const items = documents.flatMap((document) => parseListedItem(document) ?? []);
    yield* Effect.annotateCurrentSpan({ "one_password.item_count": items.length });
    return items;
  },
  Effect.scoped,
  Effect.tapError(logFailure),
);

/** `op --generate-password` recipe; omitted character sets default on, length to 32. */
function passwordRecipe(recipe: VaultMcpPasswordRecipe): string {
  const sets = (
    [
      ["letters", recipe.letters],
      ["digits", recipe.digits],
      ["symbols", recipe.symbols],
    ] as const
  )
    .filter(([, enabled]) => enabled !== false)
    .map(([name]) => name);
  const length = Math.min(64, Math.max(1, Math.trunc(recipe.length ?? 32)));
  return [...(sets.length === 0 ? ["letters", "digits", "symbols"] : sets), length].join(",");
}

const getItem = Effect.fn("OnePasswordVaultCli.getItem")(function* (
  account: ReadonlyArray<string>,
  itemId: string,
  timeout: Duration.Input,
) {
  if (!ITEM_ID_PATTERN.test(itemId)) {
    return yield* new OnePasswordCliError({ reason: "parse_failed", stage: "get" });
  }
  const run = yield* runCli(
    "get",
    yield* opCommand(["item", "get", itemId, "--format=json", "--reveal", ...account]),
    timeout,
  );
  if (run.exitCode !== 0) return yield* cliFailure("get", run.exitCode, run.stderr);
  const item = firstItem(run.stdout);
  if (item?.summary.id !== itemId) {
    return yield* new OnePasswordCliError({ reason: "parse_failed", stage: "get" });
  }
  return item;
});

interface ReadItemInput {
  readonly account?: OnePasswordAccount | undefined;
  readonly itemId: string;
  readonly timeout?: Duration.Input;
}

/** One item with its values. `op` reveals nothing of the account's other items. */
export const readItem = Effect.fn("OnePasswordVaultCli.readItem")(
  function* (input: ReadItemInput) {
    const account = yield* accountArgs(input.account, "get");
    return yield* getItem(account, input.itemId, input.timeout ?? READ_TIMEOUT);
  },
  Effect.scoped,
  Effect.tapError(logFailure),
);

type ItemReference = Pick<OnePasswordItemSummary, "id" | "vaultId">;

const batchInput = (items: readonly ItemReference[]) =>
  JSON.stringify(
    items.map(({ id, vaultId }) => (vaultId ? { id, vault: { id: vaultId } } : { id })),
  );

/** Match by id: the CLI can return items in a different order, or omit inaccessible items. */
export const readItems = Effect.fn("OnePasswordVaultCli.readItems")(
  function* (input: ListItemsInput & { readonly items: readonly ItemReference[] }) {
    const expected = new Map(input.items.map((item) => [item.id, item.vaultId]));
    const invalid = () => new OnePasswordCliError({ reason: "parse_failed", stage: "get" });
    if (
      !expected.size ||
      expected.size !== input.items.length ||
      input.items.some((item) => !ITEM_ID_PATTERN.test(item.id))
    )
      return yield* invalid();
    const account = yield* accountArgs(input.account, "get");
    const run = yield* runCli(
      "get",
      yield* opCommand(
        ["item", "get", "-", "--format=json", "--reveal", ...account],
        batchInput(input.items),
      ),
      input.timeout ?? READ_TIMEOUT,
    );
    if (run.exitCode !== 0) return yield* cliFailure("get", run.exitCode, run.stderr);
    const documents = yield* Effect.try({
      try: () => splitJsonDocuments(run.stdout),
      catch: invalid,
    });
    const parsed: ParsedOnePasswordItem[] = [];
    for (const document of documents) {
      const item = parseItem(document);
      if (!item) return yield* invalid();
      const vaultId = expected.get(item.summary.id);
      if (vaultId === undefined || (vaultId && vaultId !== item.summary.vaultId))
        return yield* invalid();
      expected.delete(item.summary.id);
      parsed.push(item);
    }
    if (expected.size > 0) return yield* invalid();
    return parsed;
  },
  Effect.scoped,
  Effect.tapError(logFailure),
);

/** Reads the item back when the write's own output lacks its fields or the expected password. */
const writtenItem = Effect.fnUntraced(function* (
  stage: "create" | "edit",
  run: { readonly exitCode: number; readonly stderr: string; readonly stdout: Uint8Array },
  options: {
    readonly account: ReadonlyArray<string>;
    readonly itemId: string | undefined;
    readonly expectsPassword: boolean;
    readonly timeout: Duration.Input;
  },
) {
  if (run.exitCode !== 0) return yield* cliFailure(stage, run.exitCode, run.stderr);
  const item = firstItem(run.stdout);
  if (
    item !== undefined &&
    item.summary.fields.length > 0 &&
    (!options.expectsPassword || item.summary.hasPassword)
  ) {
    return item;
  }
  const itemId = item?.summary.id ?? options.itemId;
  if (itemId === undefined) {
    return yield* new OnePasswordCliError({ reason: "parse_failed", stage });
  }
  return yield* getItem(options.account, itemId, options.timeout);
});

const itemTemplate = (category: "LOGIN" | "PASSWORD", title: string, password: string) =>
  JSON.stringify({
    title,
    category,
    fields: [
      ...(category === "LOGIN"
        ? [{ id: "username", type: "STRING", purpose: "USERNAME", label: "username", value: "" }]
        : []),
      {
        id: "password",
        type: "CONCEALED",
        purpose: "PASSWORD",
        label: "password",
        value: password,
      },
    ],
  });

interface CreateItemInput {
  readonly account?: OnePasswordAccount | undefined;
  readonly vault?: string;
  readonly category: "login" | "password";
  readonly title: string;
  readonly username?: string;
  readonly url?: string;
  readonly tags?: ReadonlyArray<string>;
  readonly password?:
    | { readonly kind: "generate"; readonly recipe: VaultMcpPasswordRecipe }
    | { readonly kind: "value"; readonly value: Redacted.Redacted<string> };
  readonly timeout?: Duration.Input;
}

/**
 * A given password goes through an owner-only JSON template that is removed when this returns;
 * arguments are visible to other processes. The template carries the category, so the flag is
 * left out then.
 */
export const createItem = Effect.fn("OnePasswordVaultCli.createItem")(
  function* (input: CreateItemInput) {
    const account = yield* accountArgs(input.account, "create");
    const timeout = input.timeout ?? WRITE_TIMEOUT;
    const isLogin = input.category === "login";
    const args: Array<string> = ["item", "create"];
    if (input.password?.kind === "value") {
      const fileSystem = yield* FileSystem.FileSystem;
      const templatePath = yield* fileSystem
        .makeTempFileScoped({ prefix: "t3code-op-item-", suffix: ".json" })
        .pipe(
          Effect.mapError(
            (cause) => new OnePasswordCliError({ reason: "failed", stage: "create", cause }),
          ),
        );
      const bytes = new TextEncoder().encode(
        itemTemplate(
          isLogin ? "LOGIN" : "PASSWORD",
          input.title,
          Redacted.value(input.password.value),
        ),
      );
      yield* fileSystem.chmod(templatePath, 0o600).pipe(
        Effect.andThen(fileSystem.writeFile(templatePath, bytes, { mode: 0o600 })),
        Effect.ensuring(Effect.sync(() => bytes.fill(0))),
        Effect.mapError(
          (cause) => new OnePasswordCliError({ reason: "failed", stage: "create", cause }),
        ),
      );
      args.push(`--template=${templatePath}`);
    } else {
      args.push(`--category=${isLogin ? "Login" : "Password"}`);
    }
    args.push(`--title=${input.title}`);
    if (input.vault !== undefined) args.push(`--vault=${input.vault}`);
    if (input.url !== undefined) args.push(`--url=${input.url}`);
    if (input.tags !== undefined && input.tags.length > 0)
      args.push(`--tags=${input.tags.join(",")}`);
    if (input.password?.kind === "generate") {
      args.push(`--generate-password=${passwordRecipe(input.password.recipe)}`);
    }
    if (isLogin && input.username !== undefined) args.push(`username=${input.username}`);
    args.push("--format=json", "--reveal", ...account);
    const run = yield* runCli("create", yield* opCommand(args), timeout);
    return yield* writtenItem("create", run, {
      account,
      itemId: undefined,
      expectsPassword: input.password !== undefined,
      timeout,
    });
  },
  Effect.scoped,
  Effect.tapError(logFailure),
);

interface EditItemInput {
  readonly account?: OnePasswordAccount | undefined;
  readonly itemId: string;
  readonly title?: string;
  readonly username?: string;
  readonly url?: string;
  /** Empty removes every tag. */
  readonly tags?: ReadonlyArray<string>;
  readonly generatePassword?: VaultMcpPasswordRecipe;
  readonly timeout?: Duration.Input;
}

/** Arguments only: a JSON template would overwrite the item's passkeys. */
export const editItem = Effect.fn("OnePasswordVaultCli.editItem")(
  function* (input: EditItemInput) {
    if (!ITEM_ID_PATTERN.test(input.itemId)) {
      return yield* new OnePasswordCliError({ reason: "failed", stage: "edit" });
    }
    const account = yield* accountArgs(input.account, "edit");
    const timeout = input.timeout ?? WRITE_TIMEOUT;
    const args = ["item", "edit", input.itemId];
    if (input.title !== undefined) args.push(`--title=${input.title}`);
    if (input.url !== undefined) args.push(`--url=${input.url}`);
    if (input.tags !== undefined) args.push(`--tags=${input.tags.join(",")}`);
    if (input.generatePassword !== undefined) {
      args.push(`--generate-password=${passwordRecipe(input.generatePassword)}`);
    }
    if (input.username !== undefined) args.push(`username=${input.username}`);
    args.push("--format=json", "--reveal", ...account);
    const run = yield* runCli("edit", yield* opCommand(args), timeout);
    return yield* writtenItem("edit", run, {
      account,
      itemId: input.itemId,
      expectsPassword: input.generatePassword !== undefined,
      timeout,
    });
  },
  Effect.scoped,
  Effect.tapError(logFailure),
);

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

const decodeBase32 = (input: string): Buffer | undefined => {
  const cleaned = input.replace(/\s+/g, "").toUpperCase().replace(/=+$/, "");
  if (!/^[A-Z2-7]+$/.test(cleaned)) return undefined;
  const bytes = Buffer.alloc(Math.floor((cleaned.length * 5) / 8));
  let bits = 0;
  let value = 0;
  let index = 0;
  for (const char of cleaned) {
    value = (value << 5) | BASE32_ALPHABET.indexOf(char);
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes[index++] = (value >>> bits) & 0xff;
      value &= (1 << bits) - 1;
    }
  }
  return index === 0 ? undefined : bytes;
};

const TOTP_ALGORITHMS: Readonly<Record<string, string>> = {
  SHA1: "sha1",
  SHA256: "sha256",
  SHA512: "sha512",
};

const intParam = (value: string | null, fallback: number) =>
  value === null ? fallback : /^\d{1,9}$/.test(value) ? Number(value) : Number.NaN;

const parseOtp = (otp: string) => {
  const trimmed = otp.trim();
  if (!/^otpauth:/i.test(trimmed)) {
    const key = decodeBase32(trimmed);
    return key === undefined ? undefined : { key, digits: 6, period: 30, algorithm: "sha1" };
  }
  if (!URL.canParse(trimmed)) return undefined;
  const url = new URL(trimmed);
  if (url.hostname.toLowerCase() !== "totp") return undefined;
  const secret = url.searchParams.get("secret");
  const key = secret === null ? undefined : decodeBase32(secret);
  const digits = intParam(url.searchParams.get("digits"), 6);
  const period = intParam(url.searchParams.get("period"), 30);
  const algorithm =
    TOTP_ALGORITHMS[(url.searchParams.get("algorithm") ?? "SHA1").toUpperCase().replace("-", "")];
  if (
    key === undefined ||
    algorithm === undefined ||
    !(digits >= 6 && digits <= 8) ||
    !(period >= 1)
  ) {
    return undefined;
  }
  return { key, digits, period, algorithm };
};

/** RFC 6238 code for an `otpauth://totp/...` URI or a bare base32 seed; `undefined` if invalid. */
export function totp(
  otp: string,
  nowMs: number,
):
  | { readonly code: string; readonly periodSeconds: number; readonly expiresInSeconds: number }
  | undefined {
  const params = parseOtp(otp);
  if (params === undefined || !Number.isFinite(nowMs) || nowMs < 0) return undefined;
  const seconds = Math.floor(nowMs / 1000);
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(seconds / params.period)));
  const hmac = NodeCrypto.createHmac(params.algorithm, params.key).update(counter).digest();
  params.key.fill(0);
  const offset = hmac[hmac.length - 1]! & 0x0f;
  const binary =
    ((hmac[offset]! & 0x7f) << 24) |
    (hmac[offset + 1]! << 16) |
    (hmac[offset + 2]! << 8) |
    hmac[offset + 3]!;
  return {
    code: String(binary % 10 ** params.digits).padStart(params.digits, "0"),
    periodSeconds: params.period,
    expiresInSeconds: params.period - (seconds % params.period),
  };
}
