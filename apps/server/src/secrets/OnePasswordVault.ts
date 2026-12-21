// Holds the configured account's item list in memory for the server's lifetime. An item's values
// are read from 1Password only when a client or agent first needs one of them, then stay sealed
// (AES-256-GCM, per-process key) until the next load, and are opened only to reveal, compute a
// one-time code, write a private file, or fill a preview field.
import {
  EMPTY_SECURE_NOTE_WARNING,
  ONE_PASSWORD_VAULT_SEARCH_DEFAULT_LIMIT,
  OnePasswordVaultError,
  type OnePasswordCategorySummary,
  type OnePasswordCliFailureReason,
  type OnePasswordItem,
  type OnePasswordItemField,
  type OnePasswordItemSummary,
  type OnePasswordVaultReadItemInput,
  type OnePasswordVaultRevealInput,
  type OnePasswordVaultRevealResult,
  type OnePasswordVaultSearchInput,
  type OnePasswordVaultSearchResult,
  type OnePasswordVaultSettings,
  type OnePasswordVaultStatus,
  type OnePasswordVaultSummary,
  type VaultMcpChangeInput,
  type VaultMcpChangeResult,
  type VaultMcpSearchInput,
  type VaultMcpSearchResult,
  type VaultMcpUseInput,
  type VaultMcpUseResult,
  type VaultScriptReadInput,
  type VaultScriptReadResult,
} from "@t3tools/contracts";
import * as OnePasswordCli from "@t3tools/secret-provider-onepassword/server/vault";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- random private file names, as SecretRequests does.
import * as NodeCrypto from "node:crypto";

import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import type { ChildProcessSpawner } from "effect/process";

import * as ServerConfig from "../config.ts";
import type { McpThreadInvocationScope } from "../mcp/McpInvocationContext.ts";
import * as PreviewAutomationBroker from "../mcp/PreviewAutomationBroker.ts";
import { resolveWorkspaceMcpScope } from "../mcp/WorkspaceMcpScope.ts";
import type * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import type * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as SecretRequests from "./SecretRequests.ts";
import { makeSealer, type SealedValue } from "./vaultSeal.ts";

export class OnePasswordVault extends Context.Service<
  OnePasswordVault,
  {
    /** The current status first, then every change. */
    readonly status: Stream.Stream<OnePasswordVaultStatus>;
    readonly search: (
      input: OnePasswordVaultSearchInput,
    ) => Effect.Effect<OnePasswordVaultSearchResult, OnePasswordVaultError>;
    /** One item with its fields; the first call for an item reads it from 1Password. */
    readonly readItem: (
      input: OnePasswordVaultReadItemInput,
    ) => Effect.Effect<OnePasswordItem, OnePasswordVaultError>;
    /** Plaintext for an authorized Settings client; an OTP field yields its current code. */
    readonly reveal: (
      input: OnePasswordVaultRevealInput,
    ) => Effect.Effect<OnePasswordVaultRevealResult, OnePasswordVaultError>;
    /** Settings' Load and Reload: starts one `op` run, or joins the running one, and returns. */
    readonly reload: Effect.Effect<void, OnePasswordVaultError>;
    /** Agent paths re-check `enabled && agentAccess` on every call. */
    readonly agentSearch: (
      scope: McpThreadInvocationScope,
      input: VaultMcpSearchInput,
    ) => Effect.Effect<VaultMcpSearchResult, OnePasswordVaultError>;
    readonly agentUse: (
      scope: McpThreadInvocationScope,
      input: VaultMcpUseInput,
    ) => Effect.Effect<VaultMcpUseResult, OnePasswordVaultError>;
    /** Waits for the user to approve a card in the caller's thread before `op` runs. */
    readonly agentChange: (
      scope: McpThreadInvocationScope,
      input: VaultMcpChangeInput,
    ) => Effect.Effect<VaultMcpChangeResult, OnePasswordVaultError>;
    /**
     * Values for `op://` references to fields of items already read. Never runs `op`; a
     * reference that does not resolve to exactly one such field is absent from the result.
     */
    readonly scriptRead: (
      input: VaultScriptReadInput,
    ) => Effect.Effect<VaultScriptReadResult, OnePasswordVaultError>;
  }
>()("t3/secrets/OnePasswordVault") {}

const LOAD_TIMEOUT = Duration.minutes(3);
const FILE_TTL_SECONDS = 600;
const SECRET_FILE_MAX_BYTES = 8n * 1024n;
const AGENT_SEARCH_DEFAULT_LIMIT = 20;
const DEFAULT_GENERATED_LENGTH = 32;
const REFRESH_LINE =
  "Reload all 1Password items. 1Password may ask for approval on the server's computer.";
const DISABLED_SETTINGS: OnePasswordVaultSettings = {
  enabled: false,
  account: "",
  agentAccess: false,
};

interface CachedItemBase {
  readonly haystack: string;
  /** `summary.updatedAt` in epoch milliseconds; 0 without a readable one, which sorts it last. */
  readonly updatedMillis: number;
}

/** Listed only: no value of it was read yet. */
interface ListedItem extends CachedItemBase {
  readonly summary: OnePasswordItemSummary;
  readonly sealed?: undefined;
}

interface ItemWithValues extends CachedItemBase {
  readonly summary: OnePasswordItem;
  /**
   * Every field in `summary.fields` except the one the username came from, by field id, plus
   * `<fieldId>?ssh-format=openssh` for SSH keys.
   */
  readonly sealed: ReadonlyMap<string, SealedValue>;
}

type CachedItem = ListedItem | ItemWithValues;

interface Cache {
  readonly items: ReadonlyMap<string, CachedItem>;
  readonly sorted: ReadonlyArray<CachedItem>;
  readonly sortedByUpdated: ReadonlyArray<CachedItem>;
  readonly vaults: ReadonlyArray<OnePasswordVaultSummary>;
  readonly categories: ReadonlyArray<OnePasswordCategorySummary>;
  readonly loadedAt: number;
}

interface RunningLoad {
  readonly done: Deferred.Deferred<number, OnePasswordVaultError>;
  fiber: Fiber.Fiber<void> | undefined;
}

const collator = new Intl.Collator(undefined, { sensitivity: "base" });

const hostOf = (url: string): string | undefined => {
  const host = (URL.parse(url) ?? URL.parse(`https://${url}`))?.hostname.toLowerCase();
  return host === undefined || host === "" ? undefined : host;
};

const haystackOf = (summary: OnePasswordItemSummary) =>
  [
    summary.title,
    summary.username ?? "",
    ...summary.urls.map((url) => hostOf(url) ?? ""),
    ...summary.tags,
    summary.vaultName,
    summary.category,
  ]
    .join("\n")
    .toLowerCase();

const queryWords = (query: string | undefined) =>
  (query ?? "")
    .toLowerCase()
    .split(/\s+/)
    .filter((word) => word.length > 0);

const matchesWords = (item: CachedItem, words: ReadonlyArray<string>) =>
  words.every((word) => item.haystack.includes(word));

const buildCache = (items: ReadonlyMap<string, CachedItem>, loadedAt: number): Cache => {
  const sorted = [...items.values()].toSorted(
    (a, b) =>
      collator.compare(a.summary.title, b.summary.title) ||
      a.summary.id.localeCompare(b.summary.id),
  );
  const vaults = new Map<string, OnePasswordVaultSummary>();
  const categories = new Map<string, OnePasswordCategorySummary>();
  for (const { summary } of sorted) {
    vaults.set(summary.vaultId, {
      id: summary.vaultId,
      name: summary.vaultName,
      itemCount: (vaults.get(summary.vaultId)?.itemCount ?? 0) + 1,
    });
    categories.set(summary.category, {
      id: summary.category,
      itemCount: (categories.get(summary.category)?.itemCount ?? 0) + 1,
    });
  }
  return {
    items,
    sorted,
    // The sort is stable, so items changed at the same time or never dated keep the title order.
    sortedByUpdated: sorted.toSorted((a, b) => b.updatedMillis - a.updatedMillis),
    vaults: [...vaults.values()].toSorted((a, b) => collator.compare(a.name, b.name)),
    categories: [...categories.values()].toSorted(
      (a, b) => b.itemCount - a.itemCount || a.id.localeCompare(b.id),
    ),
    loadedAt,
  };
};

const cachedItemBase = (summary: OnePasswordItemSummary): CachedItemBase => ({
  haystack: haystackOf(summary),
  updatedMillis: Date.parse(summary.updatedAt ?? "") || 0,
});

const listedItem = (summary: OnePasswordItemSummary): ListedItem => ({
  ...cachedItemBase(summary),
  summary,
});

const allWithValues = (items: ReadonlyArray<CachedItem>) =>
  items.every((item): item is ItemWithValues => item.sealed !== undefined) ? items : undefined;

const emptySecureNote = (item: ItemWithValues) =>
  item.summary.category === "SECURE_NOTE" && item.summary.fields.length === 0;

const loadFailure = (error: OnePasswordCli.OnePasswordCliError, count?: number) =>
  new OnePasswordVaultError({
    reason: "load_failed",
    cliReason: error.reason,
    detail:
      error.reason === "failed" && count !== undefined && count > 1
        ? `The 1Password CLI failed to fetch ${count} items together.`
        : error.message,
  });

const defaultSecretField = (item: ItemWithValues) =>
  item.summary.fields.find((field) => field.purpose === "PASSWORD" && item.sealed.has(field.id)) ??
  item.summary.fields.find((field) => field.type === "CONCEALED" && item.sealed.has(field.id));

const accountInput = (settings: OnePasswordVaultSettings) =>
  settings.account === "" ? {} : { account: settings.account };

const stripOneLineEnding = (value: string) =>
  value.endsWith("\r\n") ? value.slice(0, -2) : value.endsWith("\n") ? value.slice(0, -1) : value;

const SCRIPT_REF_PREFIX = "op://";
const OPENSSH_QUERY = "ssh-format=openssh";

/** `op://vault/item[/section]/field[?ssh-format=openssh]`, segments taken literally. */
const parseScriptRef = (ref: string) => {
  if (!ref.startsWith(SCRIPT_REF_PREFIX)) return undefined;
  const [path = "", query, ...rest] = ref.slice(SCRIPT_REF_PREFIX.length).split("?");
  if (rest.length > 0 || (query !== undefined && query !== OPENSSH_QUERY)) return undefined;
  const segments = path.split("/");
  if (segments.length < 3 || segments.length > 4 || segments.some((segment) => !segment)) {
    return undefined;
  }
  return {
    vault: segments[0]!,
    item: segments[1]!,
    section: segments.length === 4 ? segments[2] : undefined,
    field: segments.at(-1)!,
    openssh: query !== undefined,
  };
};

type ScriptRef = NonNullable<ReturnType<typeof parseScriptRef>>;

/** The one read item and field `ref` names; `undefined` when none or several match. */
const findScriptField = (cached: Cache, ref: ScriptRef) => {
  const vault = ref.vault.toLowerCase();
  const inVault = (item: CachedItem) =>
    item.summary.vaultId === ref.vault || item.summary.vaultName.toLowerCase() === vault;
  const byTitle = () => {
    const titled = cached.sorted.filter(
      (candidate) => candidate.summary.title === ref.item && inVault(candidate),
    );
    return titled.length === 1 ? titled[0] : undefined;
  };
  const byId = cached.items.get(ref.item);
  const item = byId !== undefined && inVault(byId) ? byId : byTitle();
  if (item?.sealed === undefined) return undefined;
  const label = ref.field.toLowerCase();
  const section = ref.section?.toLowerCase();
  const fields = item.summary.fields.filter(
    (candidate) =>
      (candidate.id === ref.field || candidate.label.toLowerCase() === label) &&
      (section === undefined || candidate.section?.toLowerCase() === section),
  );
  const field = fields.length === 1 ? fields[0] : undefined;
  // A one-time password field holds the seed, not a code.
  if (field === undefined || field.type.toUpperCase() === "OTP") return undefined;
  return { item, field };
};

const make = Effect.gen(function* () {
  const settingsService = yield* ServerSettings.ServerSettingsService;
  const config = yield* ServerConfig.ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const secretRequests = yield* SecretRequests.SecretRequests;
  const broker = yield* PreviewAutomationBroker.PreviewAutomationBroker;
  const cliContext = yield* Effect.context<
    ChildProcessSpawner.ChildProcessSpawner | FileSystem.FileSystem
  >();
  const workspaceContext = yield* Effect.context<
    Orchestrator.OrchestratorV2 | ProjectStore.ProjectStoreV2
  >();
  const layerScope = yield* Effect.scope;

  const sealer = yield* Effect.sync(makeSealer);
  const filesDir = path.join(config.secretsDir, "vault-files");
  // One `op` at a time: each run may raise a 1Password approval prompt on the server's computer.
  const opLock = yield* Semaphore.make(1);

  let current = DISABLED_SETTINGS;
  let cache: Cache | undefined;
  // Bumped whenever the cache is dropped, so a run that started before cannot install its result.
  let generation = 0;
  let running: RunningLoad | undefined;
  let activeLoad: { readonly startedAt: number } | undefined;
  let lastFailure:
    | { readonly reason: OnePasswordCliFailureReason; readonly at: number }
    | undefined;

  const computeStatus = (): OnePasswordVaultStatus => {
    if (!current.enabled) return { state: "disabled" };
    if (cache === undefined) {
      if (activeLoad !== undefined) return { state: "loading", startedAt: activeLoad.startedAt };
      if (lastFailure !== undefined) {
        return { state: "error", reason: lastFailure.reason, at: lastFailure.at };
      }
      return { state: "idle" };
    }
    return {
      state: "ready",
      loadedAt: cache.loadedAt,
      itemCount: cache.items.size,
      vaults: cache.vaults,
      categories: cache.categories,
      ...(activeLoad === undefined ? {} : { reloading: true }),
      ...(lastFailure === undefined ? {} : { reloadError: lastFailure.reason }),
    };
  };
  const statusRef = yield* SubscriptionRef.make<OnePasswordVaultStatus>({ state: "disabled" });
  // Computed under the ref's lock, so the last publish always reflects the latest state.
  const publish = SubscriptionRef.update(statusRef, computeStatus);

  const toCachedItem = (parsed: OnePasswordCli.ParsedOnePasswordItem): ItemWithValues => {
    const sealed = new Map<string, SealedValue>();
    for (const secret of parsed.secrets) sealed.set(secret.fieldId, sealer.seal(secret.value));
    return { ...cachedItemBase(parsed.summary), summary: parsed.summary, sealed };
  };

  const openSealed = (sealed: SealedValue) =>
    Effect.try({
      try: () => sealer.open(sealed),
      catch: () =>
        new OnePasswordVaultError({
          reason: "load_failed",
          detail: "A stored value could not be opened.",
        }),
    });

  const readVaultSettings = settingsService.getSettings.pipe(
    Effect.map((settings) => settings.onePasswordVault),
    Effect.mapError(
      (cause) =>
        new OnePasswordVaultError({
          reason: "disabled",
          detail: "Settings could not be read.",
          cause,
        }),
    ),
  );

  const loadedCache = Effect.suspend(() =>
    cache === undefined
      ? Effect.fail(
          new OnePasswordVaultError({ reason: running === undefined ? "not_loaded" : "loading" }),
        )
      : Effect.succeed(cache),
  );

  const requireCache = Effect.gen(function* () {
    if (!(yield* readVaultSettings).enabled) {
      return yield* new OnePasswordVaultError({ reason: "disabled" });
    }
    return yield* loadedCache;
  });

  const requireAgentAccess = Effect.gen(function* () {
    const settings = yield* readVaultSettings;
    if (!settings.enabled) return yield* new OnePasswordVaultError({ reason: "disabled" });
    if (!settings.agentAccess) {
      return yield* new OnePasswordVaultError({ reason: "agent_access_disabled" });
    }
    return settings;
  });

  const droppedLoadError = () =>
    new OnePasswordVaultError({ reason: current.enabled ? "not_loaded" : "disabled" });

  const load = Effect.fn("OnePasswordVault.load")(function* () {
    const settings = yield* readVaultSettings;
    if (!settings.enabled) return yield* new OnePasswordVaultError({ reason: "disabled" });
    const startGeneration = generation;
    const mine = { startedAt: yield* Clock.currentTimeMillis };
    activeLoad = mine;
    lastFailure = undefined;
    yield* publish;
    return yield* Effect.gen(function* () {
      const outcome = yield* OnePasswordCli.listItems({
        ...accountInput(settings),
        timeout: LOAD_TIMEOUT,
      }).pipe(Effect.provideContext(cliContext), Effect.result);
      if (generation !== startGeneration) return yield* droppedLoadError();
      const at = yield* Clock.currentTimeMillis;
      activeLoad = undefined;
      if (Result.isFailure(outcome)) {
        const { reason, stage } = outcome.failure;
        lastFailure = { reason, at };
        yield* publish;
        yield* Effect.logWarning("Could not load 1Password items", { reason, stage });
        return yield* loadFailure(outcome.failure);
      }
      // A fresh list drops every value read before, so the next use reads the current one.
      cache = buildCache(
        new Map(outcome.success.map((summary) => [summary.id, listedItem(summary)])),
        at,
      );
      yield* publish;
      yield* Effect.annotateCurrentSpan({ "vault.item_count": cache.items.size });
      yield* Effect.logInfo("Loaded 1Password items", {
        itemCount: cache.items.size,
        vaultCount: cache.vaults.length,
      });
      return cache.items.size;
    }).pipe(
      opLock.withPermits(1),
      Effect.ensuring(
        Effect.suspend(() => {
          if (activeLoad !== mine) return Effect.void;
          activeLoad = undefined;
          return publish;
        }),
      ),
    );
  });

  // Joins the running load or starts one in the layer scope, so a caller's interruption never
  // cancels a load others may be waiting for.
  const startLoad = Effect.suspend(() => {
    if (running !== undefined) return Effect.succeed(running.done);
    const run: RunningLoad = { done: Deferred.makeUnsafe(), fiber: undefined };
    running = run;
    const finish = (exit: Exit.Exit<number, OnePasswordVaultError>) =>
      Effect.suspend(() => {
        if (running === run) running = undefined;
        return Deferred.done(run.done, exit).pipe(Effect.asVoid);
      });
    return load().pipe(
      Effect.exit,
      Effect.flatMap(finish),
      Effect.onInterrupt(() => finish(Exit.fail(droppedLoadError()))),
      Effect.asVoid,
      Effect.forkIn(layerScope),
      Effect.map((fiber) => {
        run.fiber = fiber;
        return run.done;
      }),
    );
  });

  // Agents load the list on first use, so starting T3 never runs `op`.
  const agentCache = Effect.suspend(() =>
    cache !== undefined
      ? Effect.succeed(cache)
      : startLoad.pipe(Effect.flatMap(Deferred.await), Effect.andThen(loadedCache)),
  );

  const dropCache = Effect.suspend(() => {
    generation += 1;
    cache = undefined;
    activeLoad = undefined;
    lastFailure = undefined;
    const run = running;
    running = undefined;
    return run?.fiber === undefined ? Effect.void : Fiber.interrupt(run.fiber);
  });

  const wipeFiles = fileSystem
    .remove(filesDir, { recursive: true, force: true })
    .pipe(Effect.catch((cause) => Effect.logWarning("Could not clear 1Password files", { cause })));

  const applySettings = Effect.fn("OnePasswordVault.applySettings")(function* (
    next: OnePasswordVaultSettings,
  ) {
    const previous = current;
    current = next;
    if (previous.enabled && !next.enabled) {
      yield* dropCache;
      yield* wipeFiles;
      yield* publish;
    } else if (!previous.enabled && next.enabled) {
      yield* publish;
    } else if (next.enabled && previous.account !== next.account) {
      yield* dropCache;
      yield* publish;
    }
  });

  const writeItem = Effect.fn("OnePasswordVault.writeItem")(function* (
    run: Effect.Effect<
      OnePasswordCli.ParsedOnePasswordItem,
      OnePasswordCli.OnePasswordCliError,
      ChildProcessSpawner.ChildProcessSpawner | FileSystem.FileSystem
    >,
  ) {
    const startGeneration = generation;
    const parsed = yield* run.pipe(
      Effect.provideContext(cliContext),
      Effect.tapError((error) =>
        Effect.logWarning("Could not save 1Password item", {
          reason: error.reason,
          stage: error.stage,
        }),
      ),
      Effect.mapError(
        (error) => new OnePasswordVaultError({ reason: "write_failed", cliReason: error.reason }),
      ),
    );
    const item = toCachedItem(parsed);
    if (generation === startGeneration && cache !== undefined) {
      const items = new Map(cache.items);
      items.set(item.summary.id, item);
      cache = buildCache(items, cache.loadedAt);
      yield* publish;
    }
    return parsed.summary;
  }, opLock.withPermits(1));

  const lookup = (cached: Cache, itemIds: ReadonlyArray<string>) =>
    Effect.forEach(itemIds, (itemId) => {
      const item = cached.items.get(itemId);
      if (item !== undefined) return Effect.succeed(item);
      return Effect.fail(
        new OnePasswordVaultError({
          reason: "item_not_found",
          ...(itemIds.length > 1 ? { detail: `Unknown item id: ${itemId}.` } : {}),
        }),
      );
    });

  // Check again under opLock: another request may have loaded some or all of these items.
  const readValues = Effect.fn("OnePasswordVault.readValues")(function* (
    itemIds: ReadonlyArray<string>,
  ) {
    const startGeneration = generation;
    const cached = yield* loadedCache;
    const items = yield* lookup(cached, itemIds);
    const ready = allWithValues(items);
    if (ready) return ready;
    const missing = new Map<string, OnePasswordItemSummary>();
    for (const item of items) {
      if (item.sealed === undefined) missing.set(item.summary.id, item.summary);
    }
    const account = accountInput(yield* readVaultSettings);
    const requested = [...missing.values()];
    const load =
      requested.length === 1
        ? OnePasswordCli.readItem({ ...account, itemId: requested[0]!.id }).pipe(
            Effect.map((item) => [item]),
          )
        : OnePasswordCli.readItems({ ...account, items: requested });
    const parsed = yield* load.pipe(
      Effect.provideContext(cliContext),
      Effect.mapError((error) => loadFailure(error, requested.length)),
    );
    if (generation !== startGeneration) return yield* droppedLoadError();
    const next = new Map(cached.items);
    const read = new Map<string, ItemWithValues>();
    for (const entry of parsed) {
      const item = toCachedItem(entry);
      read.set(entry.summary.id, item);
      next.set(entry.summary.id, item);
    }
    cache = buildCache(next, cached.loadedAt);
    yield* Effect.annotateCurrentSpan({ "vault.read_count": read.size });
    return items.map((item) => (item.sealed !== undefined ? item : read.get(item.summary.id)!));
  }, opLock.withPermits(1));

  /** The named items with their values, in order; reads from 1Password only the ones not read yet. */
  const itemsWithValues = Effect.fn("OnePasswordVault.itemsWithValues")(function* (
    itemIds: ReadonlyArray<string>,
  ) {
    const ready = allWithValues(yield* lookup(yield* loadedCache, itemIds));
    return ready ?? (yield* readValues(itemIds));
  });

  const itemWithValues = (itemId: string) =>
    itemsWithValues([itemId]).pipe(Effect.map((items) => items[0]!));

  const valueOf = (item: ItemWithValues, field: OnePasswordItemField) => {
    const sealed = item.sealed.get(field.id);
    if (sealed !== undefined) return openSealed(sealed);
    // The one listed field without a sealed value is where the username came from.
    if (item.summary.username !== undefined) return Effect.succeed(item.summary.username);
    return Effect.fail(new OnePasswordVaultError({ reason: "field_not_found" }));
  };

  const scriptValue = (cached: Cache, ref: string) => {
    const parsed = parseScriptRef(ref);
    const target = parsed === undefined ? undefined : findScriptField(cached, parsed);
    if (parsed === undefined || target === undefined) return undefined;
    if (!parsed.openssh) return valueOf(target.item, target.field);
    const sealed = target.item.sealed.get(`${target.field.id}?${OPENSSH_QUERY}`);
    return sealed === undefined ? undefined : openSealed(sealed);
  };

  const currentCode = Effect.fn("OnePasswordVault.currentCode")(function* (
    item: ItemWithValues,
    field: OnePasswordItemField | undefined,
  ) {
    const sealed = field?.type === "OTP" ? item.sealed.get(field.id) : undefined;
    if (sealed === undefined)
      return yield* new OnePasswordVaultError({ reason: "otp_unavailable" });
    const code = OnePasswordCli.totp(yield* openSealed(sealed), yield* Clock.currentTimeMillis);
    if (code === undefined) return yield* new OnePasswordVaultError({ reason: "otp_unavailable" });
    return code;
  });

  const secretFieldFor = (
    item: ItemWithValues,
    fieldId: string | undefined,
    action: "file" | "fill",
  ): Effect.Effect<OnePasswordItemField, OnePasswordVaultError> => {
    const note =
      action === "file" && item.summary.category === "SECURE_NOTE"
        ? item.summary.fields.find(
            (candidate) =>
              candidate.purpose?.toUpperCase() === "NOTES" || candidate.id === "notesPlain",
          )
        : undefined;
    const field =
      fieldId === undefined
        ? (note ?? defaultSecretField(item))
        : item.summary.fields.find((candidate) => candidate.id === fieldId);
    if (field === undefined) {
      return Effect.fail(
        new OnePasswordVaultError({
          reason: "field_not_found",
          detail: emptySecureNote(item)
            ? `“${item.summary.title}”: ${EMPTY_SECURE_NOTE_WARNING}`
            : `t3_vault_search now lists the fields of “${item.summary.title}”.`,
        }),
      );
    }
    // A file or a filled field would hand out the seed, not a code.
    if (field.type === "OTP") {
      return Effect.fail(
        new OnePasswordVaultError({
          reason: "invalid_request",
          detail: 'Use action "otp" for a one-time password field.',
        }),
      );
    }
    return Effect.succeed(field);
  };

  const writePrivateFile = Effect.fn("OnePasswordVault.writePrivateFile")(function* (
    value: string,
  ) {
    const file = path.join(filesDir, NodeCrypto.randomBytes(16).toString("hex"));
    const partial = `${file}.partial`;
    const bytes = new TextEncoder().encode(value);
    yield* fileSystem.makeDirectory(filesDir, { recursive: true, mode: 0o700 }).pipe(
      Effect.andThen(fileSystem.chmod(filesDir, 0o700)),
      // `wx` never follows or replaces an existing path.
      Effect.andThen(fileSystem.writeFile(partial, bytes, { flag: "wx", mode: 0o600 })),
      Effect.andThen(fileSystem.rename(partial, file)),
      Effect.tapError(() => fileSystem.remove(partial, { force: true }).pipe(Effect.ignore)),
      Effect.ensuring(Effect.sync(() => bytes.fill(0))),
      Effect.mapError((cause) => new OnePasswordVaultError({ reason: "file_failed", cause })),
    );
    yield* fileSystem
      .remove(file, { force: true })
      .pipe(
        Effect.ignore,
        Effect.delay(Duration.seconds(FILE_TTL_SECONDS)),
        Effect.forkIn(layerScope),
      );
    return file;
  });

  const secretFileRejected = (detail?: string) =>
    new OnePasswordVaultError({
      reason: "secret_file_rejected",
      ...(detail === undefined ? {} : { detail }),
    });

  // Checkpoints run `git add -A` in these directories, so a secret file there would be committed.
  const workingDirectories = Effect.fn("OnePasswordVault.workingDirectories")(function* (
    scope: McpThreadInvocationScope,
  ) {
    const threadIds = new Set([scope.thread.threadId]);
    if (scope.workspaceContextThreadId !== undefined) threadIds.add(scope.workspaceContextThreadId);
    const roots: Array<string> = [];
    for (const threadId of threadIds) {
      const { workspaceRoot } = yield* resolveWorkspaceMcpScope(threadId).pipe(
        Effect.provideContext(workspaceContext),
        Effect.mapError(() =>
          secretFileRejected("The thread's working directory could not be resolved."),
        ),
      );
      roots.push(
        yield* fileSystem
          .realPath(workspaceRoot)
          .pipe(Effect.orElseSucceed(() => path.resolve(workspaceRoot))),
      );
    }
    return roots;
  });

  const checkSecretFile = Effect.fn("OnePasswordVault.checkSecretFile")(function* (
    scope: McpThreadInvocationScope,
    file: string,
  ) {
    if (!path.isAbsolute(file)) return yield* secretFileRejected();
    const real = yield* fileSystem.realPath(file).pipe(Effect.mapError(() => secretFileRejected()));
    const info = yield* fileSystem.stat(real).pipe(Effect.mapError(() => secretFileRejected()));
    if (info.type !== "File" || info.size > SECRET_FILE_MAX_BYTES) {
      return yield* secretFileRejected();
    }
    for (const root of yield* workingDirectories(scope)) {
      if (real === root || real.startsWith(`${root}${path.sep}`)) {
        return yield* secretFileRejected();
      }
    }
    return real;
  });

  const readSecretFile = Effect.fn("OnePasswordVault.readSecretFile")(function* (
    scope: McpThreadInvocationScope,
    file: string,
  ) {
    // Checked again: the file may have moved or changed while the card waited.
    const real = yield* checkSecretFile(scope, file);
    const bytes = yield* fileSystem
      .readFile(real)
      .pipe(Effect.mapError(() => secretFileRejected()));
    const tooLarge = BigInt(bytes.length) > SECRET_FILE_MAX_BYTES;
    const value = stripOneLineEnding(new TextDecoder().decode(bytes));
    bytes.fill(0);
    if (tooLarge) return yield* secretFileRejected();
    if (value.length === 0) return yield* secretFileRejected("The file is empty.");
    return Redacted.make(value);
  });

  const resolveVaultName = (cached: Cache, vault: string | undefined) => {
    if (vault === undefined) return "Private";
    const wanted = vault.toLowerCase();
    return (
      cached.vaults.find(
        (candidate) =>
          candidate.id.toLowerCase() === wanted || candidate.name.toLowerCase() === wanted,
      )?.name ?? vault
    );
  };

  interface PlannedChange {
    readonly lines: ReadonlyArray<string>;
    readonly apply: Effect.Effect<VaultMcpChangeResult, OnePasswordVaultError>;
  }

  const planChange = Effect.fn("OnePasswordVault.planChange")(function* (
    scope: McpThreadInvocationScope,
    input: VaultMcpChangeInput,
    settings: OnePasswordVaultSettings,
  ): Effect.fn.Return<PlannedChange, OnePasswordVaultError> {
    if (input.action === "refresh") {
      return {
        lines: [REFRESH_LINE],
        apply: startLoad.pipe(
          Effect.flatMap(Deferred.await),
          Effect.map((itemCount) => ({ status: "done" as const, itemCount })),
        ),
      };
    }
    const cached = yield* loadedCache;
    const invalid = (detail: string) =>
      new OnePasswordVaultError({ reason: "invalid_request", detail });

    if (input.action === "update") {
      if (input.itemId === undefined) return yield* invalid("update needs itemId.");
      const item = cached.items.get(input.itemId);
      if (item === undefined) return yield* new OnePasswordVaultError({ reason: "item_not_found" });
      if (
        input.vault !== undefined ||
        input.category !== undefined ||
        input.secretFile !== undefined
      ) {
        return yield* invalid("vault, category and secretFile work only with create.");
      }
      const changes = [
        ...(input.title === undefined ? [] : [`Title: ${input.title}`]),
        ...(input.username === undefined ? [] : [`Username: ${input.username || "(empty)"}`]),
        ...(input.url === undefined ? [] : [`Website: ${input.url}`]),
        ...(input.tags === undefined ? [] : [`Tags: ${input.tags.join(", ") || "(none)"}`]),
        ...(input.generatePassword === undefined
          ? []
          : ["Password: replaced with a new generated one"]),
      ];
      if (changes.length === 0) return yield* invalid("Nothing to change.");
      const itemId = item.summary.id;
      return {
        lines: [`Update “${item.summary.title}” in ${item.summary.vaultName}`, ...changes],
        apply: writeItem(
          OnePasswordCli.editItem({
            ...accountInput(settings),
            itemId,
            ...(input.title === undefined ? {} : { title: input.title }),
            ...(input.username === undefined ? {} : { username: input.username }),
            ...(input.url === undefined ? {} : { url: input.url }),
            ...(input.tags === undefined ? {} : { tags: input.tags }),
            ...(input.generatePassword === undefined
              ? {}
              : { generatePassword: input.generatePassword }),
          }),
        ).pipe(Effect.map((summary) => ({ status: "done" as const, item: summary }))),
      };
    }

    const title = input.title;
    if (title === undefined) return yield* invalid("create needs title.");
    if (input.secretFile !== undefined && input.generatePassword !== undefined) {
      return yield* invalid("Use either secretFile or generatePassword, not both.");
    }
    const secretFile = input.secretFile;
    if (secretFile !== undefined) yield* checkSecretFile(scope, secretFile);
    const category = input.category ?? "login";
    const lines = [
      `Create ${category} “${title}” in vault ${resolveVaultName(cached, input.vault)}`,
      ...(input.username === undefined || input.username === ""
        ? []
        : [`Username: ${input.username}`]),
      ...(input.url === undefined ? [] : [`Website: ${input.url}`]),
      ...(input.tags === undefined || input.tags.length === 0
        ? []
        : [`Tags: ${input.tags.join(", ")}`]),
      ...(input.generatePassword === undefined
        ? []
        : [
            `Password: generated by 1Password (${input.generatePassword.length ?? DEFAULT_GENERATED_LENGTH} characters)`,
          ]),
      ...(secretFile === undefined ? [] : [`Password: from file ${path.basename(secretFile)}`]),
    ];
    const create = Effect.gen(function* () {
      const password =
        secretFile !== undefined
          ? { kind: "value" as const, value: yield* readSecretFile(scope, secretFile) }
          : input.generatePassword !== undefined
            ? { kind: "generate" as const, recipe: input.generatePassword }
            : undefined;
      return yield* writeItem(
        OnePasswordCli.createItem({
          ...accountInput(settings),
          ...(input.vault === undefined ? {} : { vault: input.vault }),
          category,
          title,
          ...(input.username === undefined || input.username === ""
            ? {}
            : { username: input.username }),
          ...(input.url === undefined ? {} : { url: input.url }),
          ...(input.tags === undefined ? {} : { tags: input.tags }),
          ...(password === undefined ? {} : { password }),
        }),
      );
    });
    return {
      lines,
      apply: create.pipe(Effect.map((summary) => ({ status: "done" as const, item: summary }))),
    };
  });

  const search: OnePasswordVault["Service"]["search"] = Effect.fn("OnePasswordVault.search")(
    function* (input) {
      const cached = yield* requireCache;
      const words = queryWords(input.query);
      const category = input.category?.toLowerCase();
      const matched = (input.sort === "updated" ? cached.sortedByUpdated : cached.sorted).filter(
        (item) =>
          (input.vaultId === undefined || item.summary.vaultId === input.vaultId) &&
          (category === undefined || item.summary.category.toLowerCase() === category) &&
          matchesWords(item, words),
      );
      const offset = input.offset ?? 0;
      const limit = input.limit ?? ONE_PASSWORD_VAULT_SEARCH_DEFAULT_LIMIT;
      return {
        items: matched.slice(offset, offset + limit).map((item) => item.summary),
        total: matched.length,
        offset,
      };
    },
  );

  const reveal: OnePasswordVault["Service"]["reveal"] = Effect.fn("OnePasswordVault.reveal")(
    function* (input) {
      yield* requireCache;
      const item = yield* itemWithValues(input.itemId);
      const field = item.summary.fields.find((candidate) => candidate.id === input.fieldId);
      if (field === undefined) {
        return yield* new OnePasswordVaultError({ reason: "field_not_found" });
      }
      if (field.type === "OTP") {
        const code = yield* currentCode(item, field);
        return {
          kind: "otp" as const,
          code: code.code,
          periodSeconds: code.periodSeconds,
          expiresInSeconds: code.expiresInSeconds,
        };
      }
      return { kind: "value" as const, value: yield* valueOf(item, field) };
    },
  );

  const readItem: OnePasswordVault["Service"]["readItem"] = Effect.fn("OnePasswordVault.readItem")(
    function* (input) {
      yield* requireCache;
      return (yield* itemWithValues(input.itemId)).summary;
    },
  );

  const reload: OnePasswordVault["Service"]["reload"] = Effect.gen(function* () {
    if (!(yield* readVaultSettings).enabled) {
      return yield* new OnePasswordVaultError({ reason: "disabled" });
    }
    yield* startLoad;
  }).pipe(Effect.withSpan("OnePasswordVault.reload"));

  const agentSearch: OnePasswordVault["Service"]["agentSearch"] = Effect.fn(
    "OnePasswordVault.agentSearch",
  )(function* (_scope, input) {
    yield* requireAgentAccess;
    const cached = yield* agentCache;
    const vault = input.vault?.trim().toLowerCase() || undefined;
    const words = queryWords(input.query);
    const matched = cached.sorted.filter(
      (item) =>
        (vault === undefined ||
          item.summary.vaultId.toLowerCase() === vault ||
          item.summary.vaultName.toLowerCase() === vault) &&
        matchesWords(item, words),
    );
    return {
      items: matched
        .slice(0, input.limit ?? AGENT_SEARCH_DEFAULT_LIMIT)
        .map((item) => item.summary),
      total: matched.length,
    };
  });

  const agentUse: OnePasswordVault["Service"]["agentUse"] = Effect.fn("OnePasswordVault.agentUse")(
    function* (scope, input) {
      yield* Effect.annotateCurrentSpan({
        "vault.action": input.action,
        "vault.item_count": input.items.length,
      });
      yield* requireAgentAccess;
      if (input.action === "fill" && input.items.length !== 1) {
        return yield* new OnePasswordVaultError({
          reason: "invalid_request",
          detail: "fill takes exactly one item.",
        });
      }
      yield* agentCache;
      const items = yield* itemsWithValues(input.items.map((entry) => entry.itemId));
      const requests = input.items.map((entry, index) => ({
        fieldId: entry.fieldId,
        item: items[index]!,
      }));

      if (input.action === "prepare") {
        return {
          results: items.map((item) => ({
            action: "prepare" as const,
            itemId: item.summary.id,
            itemTitle: item.summary.title,
            fields: item.summary.fields,
            ...(emptySecureNote(item) ? { warning: EMPTY_SECURE_NOTE_WARNING } : {}),
          })),
        };
      }

      if (input.action === "otp") {
        const results = yield* Effect.forEach(requests, ({ fieldId, item }) =>
          Effect.gen(function* () {
            const field =
              fieldId === undefined
                ? item.summary.fields.find((candidate) => candidate.type === "OTP")
                : item.summary.fields.find((candidate) => candidate.id === fieldId);
            const code = yield* currentCode(item, field);
            return {
              action: "otp" as const,
              itemId: item.summary.id,
              code: code.code,
              expiresInSeconds: code.expiresInSeconds,
              itemTitle: item.summary.title,
            };
          }),
        );
        return { results };
      }

      if (input.action === "file") {
        // Every field is checked before the first file is written.
        const chosen = yield* Effect.forEach(requests, ({ fieldId, item }) =>
          secretFieldFor(item, fieldId, "file").pipe(Effect.map((field) => ({ field, item }))),
        );
        const results = yield* Effect.forEach(chosen, ({ field, item }) =>
          Effect.gen(function* () {
            const file = yield* writePrivateFile(yield* valueOf(item, field));
            return {
              action: "file" as const,
              itemId: item.summary.id,
              file,
              itemTitle: item.summary.title,
              fieldLabel: field.label,
              expiresInSeconds: FILE_TTL_SECONDS,
            };
          }),
        );
        return { results };
      }

      const { fieldId, item } = requests[0]!;
      const locator = input.locator;
      if (locator === undefined) {
        return yield* new OnePasswordVaultError({
          reason: "invalid_request",
          detail: "fill needs the password field's locator from preview_snapshot.",
        });
      }
      const allowedHosts = [...new Set(item.summary.urls.flatMap((url) => hostOf(url) ?? []))];
      if (allowedHosts.length === 0) {
        return yield* new OnePasswordVaultError({ reason: "no_website" });
      }
      const field = yield* secretFieldFor(item, fieldId, "fill");
      const value = yield* valueOf(item, field);
      yield* broker
        .fillSecret({
          scope,
          ...(input.tabId === undefined ? {} : { tabId: input.tabId }),
          locator,
          value: Redacted.make(value),
          allowedHosts,
        })
        .pipe(
          Effect.mapError(
            (error) =>
              new OnePasswordVaultError({
                reason: "fill_rejected",
                ...(error.reason === "no_server_browser"
                  ? { detail: "No preview browser is open on the server." }
                  : error.reason === "tab_not_found"
                    ? { detail: "That preview tab is not open." }
                    : {}),
              }),
          ),
        );
      return {
        results: [
          {
            action: "fill" as const,
            itemId: item.summary.id,
            itemTitle: item.summary.title,
            fieldLabel: field.label,
          },
        ],
      };
    },
  );

  const agentChange: OnePasswordVault["Service"]["agentChange"] = Effect.fn(
    "OnePasswordVault.agentChange",
  )(function* (scope, input) {
    yield* Effect.annotateCurrentSpan({ "vault.action": input.action });
    const settings = yield* requireAgentAccess;
    const planned = yield* planChange(scope, input, settings);
    const answer = yield* secretRequests
      .ask({
        scope,
        operation: "vault",
        ...(input.clientRequestId === undefined ? {} : { clientRequestId: input.clientRequestId }),
        label:
          input.action === "refresh" ? "Approve 1Password refresh" : "Approve 1Password change",
        reason: input.reason,
        confirm: {
          kind: input.action === "refresh" ? "vault_refresh" : "vault_write",
          lines: planned.lines,
        },
        ...(input.timeoutMs === undefined ? {} : { timeoutMs: input.timeoutMs }),
      })
      .pipe(
        Effect.mapError(
          (cause) =>
            new OnePasswordVaultError({
              reason: cause.reason === "no_active_run" ? "no_active_run" : "request_failed",
              cause,
            }),
        ),
      );
    yield* Effect.annotateCurrentSpan({ "vault.approval": answer.status });
    if (answer.status !== "saved") return { status: answer.status };
    // The user may have turned the integration or agent access off while the card waited.
    yield* requireAgentAccess;
    return yield* planned.apply;
  });

  const scriptRead: OnePasswordVault["Service"]["scriptRead"] = Effect.fn(
    "OnePasswordVault.scriptRead",
  )(function* (input) {
    yield* Effect.annotateCurrentSpan({ "vault.ref_count": input.refs.length });
    yield* requireAgentAccess;
    const values: Record<string, string> = {};
    const cached = cache;
    if (cached === undefined) return { values };
    for (const ref of input.refs) {
      const read = scriptValue(cached, ref);
      if (read === undefined) continue;
      const value = yield* Effect.option(read);
      if (Option.isSome(value)) values[ref] = value.value;
    }
    yield* Effect.annotateCurrentSpan({ "vault.hit_count": Object.keys(values).length });
    return { values };
  });

  const changes = yield* settingsService.subscribeChanges;
  current = yield* settingsService.getSettings.pipe(
    Effect.map((settings) => settings.onePasswordVault),
    Effect.catch((cause) =>
      Effect.logWarning("Could not read 1Password settings", { cause }).pipe(
        Effect.as(DISABLED_SETTINGS),
      ),
    ),
  );
  yield* wipeFiles;
  yield* Effect.addFinalizer(() => wipeFiles);
  yield* publish;
  yield* Stream.runForEach(changes, (settings) => applySettings(settings.onePasswordVault)).pipe(
    Effect.forkScoped,
  );

  return OnePasswordVault.of({
    status: SubscriptionRef.changes(statusRef),
    search,
    readItem,
    reveal,
    reload,
    agentSearch,
    agentUse,
    agentChange,
    scriptRead,
  });
});

export const layer = Layer.effect(OnePasswordVault, make);
