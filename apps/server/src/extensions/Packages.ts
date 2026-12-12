// @effect-diagnostics nodeBuiltinImport:off - Node filesystem boundary for the package store and extension worker.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import { ExtensionPackage, type ExtensionsCommand } from "@t3tools/contracts";
import { GitExtensionCatalog } from "./GitExtensionCatalog.ts";
import { extensionSearchScore } from "@t3tools/shared/extensionSearch";
import { compareSemverVersions } from "@t3tools/shared/semver";
import * as Schema from "effect/Schema";
import { MAX_ARCHIVE_BYTES } from "@t3tools/shared/extensionArchive";
import { extract, inspectArchive, verifyRelease } from "./PackageArchive.ts";
import { catalogUrl, PackageCatalog } from "./PackageCatalog.ts";

const Registry = Schema.Struct({
  installed: Schema.Array(
    Schema.Struct({
      directory: Schema.String.check(Schema.isPattern(/^pkg-[a-zA-Z0-9]{6}$/)),
      item: ExtensionPackage,
    }),
  ),
  sources: Schema.Array(Schema.String),
});
type Registry = typeof Registry.Type;
const decodeRegistry = Schema.decodeUnknownSync(Schema.fromJsonString(Registry));
const empty: Registry = { installed: [], sources: [] };

type Install = Pick<
  ExtensionsCommand,
  "name" | "version" | "source" | "archive" | "digest" | "commit" | "replaceSource"
>;

function localArchive(base64: string) {
  if (!base64 || base64.length > (MAX_ARCHIVE_BYTES / 3) * 4 || base64.length % 4 !== 0)
    throw new Error("Invalid extension archive size.");
  const bytes = Buffer.from(base64, "base64");
  if (bytes.toString("base64") !== base64) throw new Error("Invalid extension archive encoding.");
  return bytes;
}

function withUpdate(item: ExtensionPackage, available: readonly ExtensionPackage[]) {
  const match = available.find((hit) => hit.name === item.name && hit.source === item.source);
  return match && compareSemverVersions(match.version, item.version) > 0
    ? { ...item, update: match.version }
    : item;
}

/** One store per environment. Only publishing the registry makes a staged package visible. */
export class ExtensionPackages {
  readonly #root: string;
  readonly #trusted: (item: ExtensionPackage) => boolean;
  readonly #catalog: PackageCatalog;
  readonly git: GitExtensionCatalog;
  #state: Registry | undefined;
  #available: readonly ExtensionPackage[] = [];
  #pending: Promise<void> = Promise.resolve();

  constructor(
    root: string,
    options?: {
      fetch?: ConstructorParameters<typeof PackageCatalog>[0];
      notify?: () => void;
      trusted?: (item: ExtensionPackage) => boolean;
      git?: GitExtensionCatalog;
      now?: () => number;
    },
  ) {
    this.#root = NodePath.resolve(root, "package-store");
    this.#trusted = options?.trusted ?? (() => false);
    this.#catalog = new PackageCatalog(options?.fetch);
    this.git =
      options?.git ??
      new GitExtensionCatalog(
        root,
        options?.notify ?? (() => {}),
        options?.now ? { now: options.now } : {},
      );
  }

  #serial<T>(f: (state: Registry) => Promise<T>) {
    const run = this.#pending.then(async () => {
      this.#state ??= await this.#initialize();
      return f(this.#state);
    });
    this.#pending = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  async #initialize() {
    await NodeFSP.mkdir(this.#root, { recursive: true, mode: 0o700 });
    const raw = await NodeFSP.readFile(NodePath.join(this.#root, "registry.json"), "utf8").catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return undefined;
        throw new Error("Cannot read the extension registry.");
      },
    );
    if (raw === undefined) return empty;
    let state: Registry;
    try {
      state = decodeRegistry(raw);
    } catch {
      throw new Error("Invalid extension registry.");
    }
    // Older builds seeded a package without a user action. Keep copies explicitly trusted in a chat.
    const retired = state.installed.filter(
      ({ item }) => item.source === "bundled" && !this.#trusted(item),
    );
    if (!retired.length) return state;
    const next = {
      ...state,
      installed: state.installed.filter((entry) => !retired.includes(entry)),
    };
    await this.#save(next);
    for (const entry of retired) await this.#retire(entry.directory);
    return next;
  }

  async #save(state: Registry) {
    const staging = await NodeFSP.mkdtemp(NodePath.join(this.#root, ".registry-"));
    try {
      const temporary = NodePath.join(staging, "registry.json");
      await NodeFSP.writeFile(temporary, JSON.stringify(state), {
        flag: "wx",
        mode: 0o600,
        flush: true,
      });
      await NodeFSP.rename(temporary, NodePath.join(this.#root, "registry.json"));
      this.#state = state;
    } finally {
      await NodeFSP.rm(staging, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  async #publish(
    state: Registry,
    bytes: Uint8Array,
    parsed: Awaited<ReturnType<typeof inspectArchive>>,
  ) {
    const prior = state.installed.find((record) => record.item.name === parsed.item.name);
    const item: ExtensionPackage = {
      ...parsed.item,
      history: [
        ...new Set([
          parsed.item.version,
          ...parsed.item.history,
          ...(prior?.item.source === parsed.item.source ? prior.item.history : []),
        ]),
      ].slice(0, 50),
    };
    const path = await NodeFSP.mkdtemp(NodePath.join(this.#root, "pkg-"));
    try {
      await extract(path, bytes, parsed.files);
      await this.#save({
        ...state,
        installed: [
          ...state.installed.filter((record) => record !== prior),
          { directory: NodePath.basename(path), item },
        ],
      });
    } catch {
      await NodeFSP.rm(path, { recursive: true, force: true }).catch(() => undefined);
      throw new Error("Could not install this extension. The previous installation is unchanged.");
    }
    if (prior) await this.#retire(prior.directory);
    return item;
  }

  async #retire(directory: string) {
    // A previous Windows worker can still hold these files after the registry switched versions.
    await NodeFSP.rm(NodePath.join(this.#root, directory), {
      recursive: true,
      force: true,
      maxRetries: 3,
    }).catch(() => undefined);
  }

  async list(): Promise<ExtensionPackage[]> {
    const git = await this.git.list();
    return this.#serial(async (state) =>
      state.installed.map(({ item }) => {
        if (!item.git) return withUpdate(item, this.#available);
        const same = git.filter((hit) => hit.source === item.source && hit.name === item.name);
        const latest = same[0];
        return withUpdate(
          latest?.git
            ? {
                ...item,
                git: { ...item.git, label: latest.git.label },
                history: [...new Set([...same.map((pkg) => pkg.version), ...item.history])],
              }
            : item,
          same,
        );
      }),
    );
  }

  sources(): Promise<string[]> {
    return this.#serial(async (state) => [...state.sources]);
  }

  setSources(urls: readonly string[]) {
    return this.#serial(async (state) => {
      if (urls.length > 12) throw new Error("Too many extension catalogs.");
      await this.#save({ ...state, sources: [...new Set(urls.map(catalogUrl))] });
      this.#available = [];
    });
  }

  async search(query: string, includeNpm?: boolean): Promise<ExtensionPackage[]> {
    const state = await this.#serial(async (state) => state);
    const term = query.trim().toLowerCase();
    const useNpm = includeNpm ?? (await this.git.sources()).length === 0;
    const results = await this.#catalog.search(
      term,
      state.sources,
      state.installed.map((record) => record.item),
      useNpm,
    );
    if (!term && this.#state === state) this.#available = results;
    const git = await this.git.list();
    return [...results, ...git]
      .filter((hit) => hit.source === "npm" || extensionSearchScore(hit, term) > 0)
      .map((hit) => {
        const current = state.installed.find(
          (record) => record.item.name === hit.name && record.item.source === hit.source,
        )?.item;
        return current && compareSemverVersions(hit.version, current.version) > 0
          ? { ...hit, update: hit.version }
          : hit;
      });
  }

  async inspect(archive: string) {
    return (await inspectArchive(localArchive(archive), "local")).item;
  }

  private async gitRelease(input: Install) {
    const release = (await this.git.list()).find(
      (item) =>
        item.source === input.source && item.name === input.name && item.version === input.version,
    );
    if (!release?.git || release.git.commit !== input.commit || release.digest !== input.digest)
      throw new Error(
        "The Git release changed or is no longer available. Refresh and review it again.",
      );
    return release;
  }

  async install(input: Install) {
    const source = input.source ?? (input.archive !== undefined ? "local" : "npm");
    let bytes: Uint8Array;
    let release: ExtensionPackage | undefined;
    let version = input.version;
    if (input.archive !== undefined) {
      if (source !== "local") throw new Error("A local archive cannot claim a registry source.");
      bytes = localArchive(input.archive);
    } else if (source.startsWith("git:")) {
      release = await this.gitRelease(input);
      bytes = await this.git.download(release);
    } else {
      if (!input.name) throw new Error("Choose an extension package.");
      const download = await this.#catalog.download(
        input.name,
        version,
        source,
        await this.sources(),
      );
      bytes = download.bytes;
      version = download.version;
    }
    const parsed = await inspectArchive(bytes, source);
    if (
      (release || input.archive !== undefined) &&
      input.digest !== undefined &&
      parsed.item.digest !== input.digest
    ) {
      throw new Error("The extension archive differs from the reviewed package.");
    }
    if (
      (input.name !== undefined && parsed.item.name !== input.name) ||
      (version !== undefined && parsed.item.version !== version)
    ) {
      throw new Error("Downloaded package does not match the selected extension.");
    }
    return this.#serial(async (state) => {
      const prior = state.installed.find((record) => record.item.name === parsed.item.name)?.item;
      if (prior && prior.source !== source && input.replaceSource !== prior.source) {
        throw new Error("Confirm the change of package source before installing.");
      }
      if (input.replaceSource !== undefined && input.replaceSource !== prior?.source)
        throw new Error("The installed source changed. Review the package again.");
      if (release) {
        const current = await this.gitRelease(input);
        return this.#publish(state, bytes, {
          ...parsed,
          item: { ...parsed.item, git: current.git!, history: current.history },
        });
      }
      if (source !== "npm" && source !== "local" && !state.sources.includes(source))
        throw new Error("Extension catalog was removed.");
      return this.#publish(state, bytes, parsed);
    });
  }

  uninstall(name: string) {
    return this.#serial(async (state) => {
      const prior = state.installed.find((record) => record.item.name === name);
      if (!prior) return;
      await this.#save({
        ...state,
        installed: state.installed.filter((record) => record !== prior),
      });
      await this.#retire(prior.directory);
    });
  }

  verify(name: string, digest: string): Promise<string> {
    return this.#serial(async (state) => {
      const record = state.installed.find((record) => record.item.name === name);
      if (!record || record.item.digest !== digest)
        throw new Error("The approved version is no longer installed.");
      return verifyRelease(NodePath.join(this.#root, record.directory), record.item);
    });
  }
}
