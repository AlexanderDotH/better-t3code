// @effect-diagnostics nodeBuiltinImport:off -- Git and the package store share a private filesystem cache.
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import {
  ExtensionPackage,
  GitExtensionSource,
  type GitExtensionSourceInput,
} from "@t3tools/contracts";
import { digestOf, MAX_ARCHIVE_BYTES } from "@t3tools/shared/extensionArchive";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import { readGitPackages } from "./GitPackages.ts";
import { GitTransport, GitTransportError, validateGitSource } from "./GitTransport.ts";

const sourceLimit = 12;
const syncInterval = 60 * 60 * 1000;
const digestPattern = /^[a-f0-9]{64}$/;
const cacheName = /^release-[a-zA-Z0-9]{6}$/;
const savedSources = Schema.Array(
  Schema.Struct({
    source: Schema.Struct({
      ...GitExtensionSource.fields,
      id: Schema.String.check(Schema.isPattern(/^[a-f0-9-]{36}$/)),
    }),
    directory: Schema.optionalKey(Schema.String.check(Schema.isPattern(cacheName))),
  }),
).check(Schema.isMaxLength(sourceLimit));
const decodeSources = Schema.decodeUnknownSync(Schema.fromJsonString(savedSources));
const decodeIndex = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Array(ExtensionPackage)));

type Entry = (typeof savedSources.Type)[number] & { readonly items: readonly ExtensionPackage[] };
type CatalogTransport = Pick<
  GitTransport,
  "test" | "fetch" | "tree" | "read" | "remove" | "close"
> &
  Partial<Pick<GitTransport, "readMany">>;

function config(input: GitExtensionSourceInput) {
  const branch = input.branch?.trim(),
    directory = input.directory?.trim();
  const normalized = {
    label: input.label.trim(),
    url: input.url.trim(),
    autoSync: input.autoSync,
    paused: input.paused,
    ...(branch ? { branch } : {}),
    ...(directory ? { directory } : {}),
  };
  validateGitSource(normalized);
  return normalized;
}

const matches = (a: GitExtensionSourceInput, b: GitExtensionSourceInput) =>
  a.url === b.url && a.branch === b.branch && a.directory === b.directory;

const isTransportError = Schema.is(GitTransportError);
const diagnostic = (cause: unknown) =>
  isTransportError(cause)
    ? cause.message
    : "Could not synchronize this Git catalog. Check the repository and cache.";

async function readFile(file: string, limit: number) {
  const stat = await NodeFSP.lstat(file);
  if (!stat.isFile() || stat.size > limit) throw new Error("Invalid Git catalog file.");
  return NodeFSP.readFile(file);
}

/** Archive bytes and metadata become visible together when the registry switches directories. */
export class GitExtensionCatalog {
  readonly #transport: CatalogTransport;
  readonly #root: string;
  readonly #notify: () => void;
  readonly #now: () => number;
  readonly #syncs = new Map<string, Promise<void>>();
  readonly #dirty = new Set<string>();
  readonly #lastAttempt = new Map<string, number>();
  #entries = new Map<string, Entry>();
  #loaded: Promise<void> | undefined;
  #writes = Promise.resolve();
  #closed = false;
  #detach: (() => void) | undefined;

  constructor(
    root: string,
    notify: () => void,
    options?: { transport?: CatalogTransport; now?: () => number; signal?: AbortSignal },
  ) {
    this.#root = NodePath.resolve(root, "git-catalog");
    this.#notify = notify;
    this.#now = options?.now ?? Date.now;
    this.#transport = options?.transport ?? new GitTransport(this.#root);
    const signal = options?.signal;
    if (signal?.aborted) this.close();
    else if (signal) {
      const onAbort = () => this.close();
      signal.addEventListener("abort", onAbort, { once: true });
      this.#detach = () => signal.removeEventListener("abort", onAbort);
    }
  }

  close() {
    if (this.#closed) return;
    this.#closed = true;
    this.#detach?.();
    this.#transport.close();
  }

  async #load() {
    const file = NodePath.join(this.#root, "sources.json");
    const raw = await readFile(file, 1024 * 1024).catch((err: NodeJS.ErrnoException) => {
      if (err.code === "ENOENT") return undefined;
      throw new Error("Cannot read Git catalog sources.");
    });
    const entries = raw ? decodeSources(raw.toString("utf8")) : [];
    const retained = new Set<string>();
    for (const { source, directory } of entries) {
      validateGitSource(source);
      let items: readonly ExtensionPackage[] = [];
      if (directory) {
        try {
          const index = await readFile(
            NodePath.join(this.#root, directory, "index.json"),
            1024 * 1024,
          );
          items = decodeIndex(index.toString("utf8"));
          if (
            items.some(
              (item) =>
                !digestPattern.test(item.digest) ||
                item.source !== "git:" + source.id ||
                !item.git ||
                item.git.commit !== source.commit ||
                item.git.url !== source.url,
            )
          )
            throw new Error("Invalid Git catalog.");
          retained.add(directory);
        } catch {
          this.#dirty.add(source.id);
          this.#entries.set(source.id, {
            source: {
              ...source,
              count: 0,
              error: "The local catalog is damaged. Refresh this source.",
            },
            items: [],
          });
          continue;
        }
      }
      this.#entries.set(source.id, { source, items, ...(directory ? { directory } : {}) });
    }
    const names = await NodeFSP.readdir(this.#root).catch(() => []);
    for (const name of names)
      if (cacheName.test(name) && !retained.has(name)) await this.#discard(name);
  }

  #ready() {
    if (this.#closed) throw new Error("The Git catalog has stopped.");
    return (this.#loaded ??= this.#load());
  }

  async #discard(directory: string) {
    await NodeFSP.rm(NodePath.join(this.#root, directory), { recursive: true, force: true }).catch(
      () => undefined,
    );
  }

  // Fetch and parse in parallel. Only serialize the short commit that updates the shared source list.
  #change<T>(edit: (entries: Map<string, Entry>) => T) {
    const run = this.#writes.then(async () => {
      if (this.#closed) throw new Error("The Git catalog has stopped.");
      const next = new Map(this.#entries);
      const result = edit(next);
      await NodeFSP.mkdir(this.#root, { recursive: true, mode: 0o700 });
      const tmp = NodePath.join(this.#root, ".sources-" + NodeCrypto.randomUUID());
      try {
        const data = JSON.stringify(
          [...next.values()].map(({ source, directory }) => ({ source, directory })),
        );
        await NodeFSP.writeFile(tmp, data, { mode: 0o600, flag: "wx", flush: true });
        await NodeFSP.rename(tmp, NodePath.join(this.#root, "sources.json"));
      } finally {
        await NodeFSP.rm(tmp, { force: true }).catch(() => undefined);
      }
      this.#entries = next;
      return result;
    });
    this.#writes = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  async sources(): Promise<readonly GitExtensionSource[]> {
    await this.#ready();
    return [...this.#entries.values()].map(({ source }) => ({
      ...source,
      syncing: this.#syncs.has(source.id),
    }));
  }

  async list(): Promise<readonly ExtensionPackage[]> {
    await this.#ready();
    return [...this.#entries.values()].flatMap(({ source, items }) =>
      items.map((item) =>
        item.git && item.git.label !== source.label
          ? { ...item, git: { ...item.git, label: source.label } }
          : item,
      ),
    );
  }

  async test(input: GitExtensionSourceInput) {
    await this.#ready();
    try {
      return (await this.#transport.test(config(input))).commit;
    } catch (error) {
      // oxlint-disable-next-line preserve-caught-error -- Raw transport diagnostics can contain credentials.
      throw new Error(diagnostic(error));
    }
  }

  async save(input: GitExtensionSourceInput) {
    await this.#ready();
    const settings = config(input);
    const { id, previous, sync } = await this.#change((entries) => {
      const prior = input.id ? entries.get(input.id) : undefined;
      if (input.id && !prior) throw new Error("Git source no longer exists.");
      if (!prior && entries.size >= sourceLimit) throw new Error("Too many Git sources.");
      if ([...entries.values()].some((e) => e !== prior && matches(e.source, settings)))
        throw new Error("This Git source already exists.");
      if (prior && matches(prior.source, settings)) {
        entries.set(prior.source.id, { ...prior, source: { ...prior.source, ...settings } });
        return {
          id: prior.source.id,
          previous: undefined,
          sync: prior.source.paused && !settings.paused,
        };
      }
      const id = NodeCrypto.randomUUID();
      if (prior) entries.delete(prior.source.id);
      entries.set(id, {
        source: { ...settings, id, count: 0, warnings: [], syncing: false },
        items: [],
      });
      return { id, previous: prior, sync: !settings.paused };
    });
    this.#notify();
    if (previous) await this.#retire(previous);
    if (sync) await this.#sync(id);
  }

  /**
   * Seed suggested default sources once. Every URL ever seeded is recorded in a marker file, so a
   * source the user later removes never reappears. A failed seed still records its URL to avoid a
   * retry loop on every start.
   */
  async ensureDefaults(defaults: readonly GitExtensionSourceInput[]) {
    if (defaults.length === 0) return;
    await this.#ready();
    const markerPath = NodePath.join(this.#root, "seeded-defaults.json");
    const seeded = new Set<string>();
    try {
      const parsed: unknown = JSON.parse(await NodeFSP.readFile(markerPath, "utf8"));
      if (Array.isArray(parsed))
        for (const url of parsed) if (typeof url === "string") seeded.add(url);
    } catch {
      // No marker yet, or an unreadable one: nothing has been seeded.
    }
    const existing = new Set([...this.#entries.values()].map((e) => e.source.url));
    let changed = false;
    for (const source of defaults) {
      const url = source.url.trim();
      if (seeded.has(url)) continue;
      seeded.add(url);
      changed = true;
      if (existing.has(url)) continue;
      try {
        await this.save(source);
      } catch {
        // Keep the marker so a default that cannot be added is not retried on every start.
      }
    }
    if (!changed) return;
    await NodeFSP.mkdir(this.#root, { recursive: true, mode: 0o700 }).catch(() => undefined);
    const tmp = NodePath.join(this.#root, ".seeded-" + NodeCrypto.randomUUID());
    try {
      await NodeFSP.writeFile(tmp, JSON.stringify([...seeded]), {
        mode: 0o600,
        flag: "wx",
        flush: true,
      });
      await NodeFSP.rename(tmp, markerPath);
    } catch {
      await NodeFSP.rm(tmp, { force: true }).catch(() => undefined);
    }
  }

  async #retire(entry: Entry) {
    const id = entry.source.id;
    this.#dirty.delete(id);
    this.#lastAttempt.delete(id);
    await this.#syncs.get(id)?.catch(() => undefined);
    if (entry.directory) await this.#discard(entry.directory);
    await this.#transport.remove(id);
  }

  async remove(id: string) {
    await this.#ready();
    const old = await this.#change((entries) => {
      const entry = entries.get(id);
      if (!entry) throw new Error("Unknown Git source.");
      entries.delete(id);
      return entry;
    });
    this.#notify();
    await this.#retire(old);
  }

  async sync(id?: string) {
    await this.#ready();
    if (id !== undefined) return this.#sync(id);
    await this.#all(false);
  }

  async syncDue() {
    await this.#ready();
    await this.#all(true);
  }

  async #all(automatic: boolean) {
    const eligible = [...this.#entries.values()].filter(({ source }) => {
      if (source.paused) return false;
      if (!automatic) return true;
      if (!source.autoSync) return false;
      const previous =
        this.#lastAttempt.get(source.id) ??
        (source.lastSync
          ? DateTime.toEpochMillis(DateTime.makeUnsafe(source.lastSync))
          : undefined);
      return previous === undefined || this.#now() - previous >= syncInterval;
    });
    // Limit memory held by simultaneous Git trees, decompression and archive validation.
    for (let i = 0; i < eligible.length; i += 2) {
      await Promise.allSettled(
        eligible.slice(i, i + 2).map(async ({ source }) => {
          const current = this.#entries.get(source.id);
          if (current && !current.source.paused && (!automatic || current.source.autoSync))
            await this.#sync(source.id);
        }),
      );
    }
  }

  #sync(id: string) {
    const existing = this.#syncs.get(id);
    if (existing) return existing;
    const entry = this.#entries.get(id);
    if (!entry) throw new Error("Unknown Git source.");
    if (this.#closed) throw new Error("The Git catalog has stopped.");
    this.#lastAttempt.set(id, this.#now());
    const run = this.#refresh(entry).finally(() => {
      this.#syncs.delete(id);
      if (!this.#closed) this.#notify();
    });
    this.#syncs.set(id, run);
    this.#notify();
    return run;
  }

  async #refresh(entry: Entry) {
    const { source } = entry;
    const { id } = source;
    let staged: string | undefined;
    try {
      const { commit } = await this.#transport.fetch(source, source.commit);
      if (this.#closed || !this.#entries.has(id)) return;
      let next = entry;
      if (!entry.directory || commit !== source.commit || this.#dirty.has(id)) {
        const { packages, warnings } = await readGitPackages(this.#transport, source, commit);
        if (this.#closed || !this.#entries.has(id)) return;
        const items = packages.map(({ item }) => item);
        const index = JSON.stringify(items);
        if (Buffer.byteLength(index) > 1024 * 1024)
          throw new Error("Git catalog index exceeds its size budget.");
        staged = await NodeFSP.mkdtemp(NodePath.join(this.#root, "release-"));
        for (const { item, bytes } of packages) {
          if (!digestPattern.test(item.digest) || item.digest !== digestOf(bytes))
            throw new Error("Invalid Git package digest.");
          await NodeFSP.writeFile(NodePath.join(staged, item.digest + ".tgz"), bytes, {
            mode: 0o600,
            flag: "wx",
          });
        }
        await NodeFSP.writeFile(NodePath.join(staged, "index.json"), index, {
          mode: 0o600,
          flag: "wx",
        });
        next = {
          source: {
            ...source,
            commit,
            warnings: warnings.slice(0, 40).map((w) => w.slice(0, 512)),
            count: new Set(items.map((item) => item.name)).size,
          },
          items,
          directory: NodePath.basename(staged),
        };
      }
      const published = await this.#change((entries) => {
        const current = entries.get(id);
        if (!current) return false;
        const { error: _error, ...settings } = current.source;
        entries.set(id, {
          ...next,
          source: {
            ...settings,
            commit,
            count: next.source.count,
            warnings: next.source.warnings,
            lastSync: DateTime.formatIso(DateTime.makeUnsafe(this.#now())),
          },
        });
        return true;
      });
      if (published && staged) {
        staged = undefined;
        this.#dirty.delete(id);
        if (entry.directory) await this.#discard(entry.directory);
      }
    } catch (error) {
      if (this.#closed || !this.#entries.has(id)) return;
      await this.#change((entries) => {
        const current = entries.get(id);
        if (current)
          entries.set(id, { ...current, source: { ...current.source, error: diagnostic(error) } });
      });
    } finally {
      if (staged) await this.#discard(NodePath.basename(staged));
    }
  }

  async download(pkg: ExtensionPackage): Promise<Uint8Array> {
    await this.#ready();
    const id = pkg.source.slice("git:".length);
    const entry = this.#entries.get(id);
    if (
      !entry?.directory ||
      !pkg.git ||
      entry.source.commit !== pkg.git.commit ||
      !entry.items.some(
        (item) =>
          item.source === pkg.source &&
          item.name === pkg.name &&
          item.version === pkg.version &&
          item.digest === pkg.digest,
      )
    )
      throw new Error("Git source changed. Refresh and review the package again.");
    try {
      const bytes = await readFile(
        NodePath.join(this.#root, entry.directory, pkg.digest + ".tgz"),
        MAX_ARCHIVE_BYTES,
      );
      if (this.#entries.get(id)?.directory !== entry.directory || this.#closed)
        throw new Error("Git source changed.");
      if (digestOf(bytes) !== pkg.digest) throw new Error("Git package checksum changed.");
      return bytes;
    } catch {
      if (this.#entries.has(id)) this.#dirty.add(id);
      throw new Error("Git package cache changed. Refresh and review the package again.");
    }
  }
}
