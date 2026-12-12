// @effect-diagnostics nodeBuiltinImport:off - Node adapter for verifying npm subresource integrity.
import * as NodeCrypto from "node:crypto";
import { ExtensionManifest, type ExtensionPackage } from "@t3tools/contracts";
import { compareSemverVersions } from "@t3tools/shared/semver";
import * as Schema from "effect/Schema";
import {
  digestOf,
  MAX_ARCHIVE_BYTES,
  packageName,
  packageVersion,
} from "@t3tools/shared/extensionArchive";

const NPM = "https://registry.npmjs.org";
const KEYWORD = "better-t3-extension";
const MAX_JSON_BYTES = 2 * 1024 * 1024;
const sha256 = Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/));
const summary = {
  name: packageName,
  version: packageVersion,
  description: Schema.optional(Schema.String),
  betterT3: Schema.optional(ExtensionManifest),
  preview: Schema.optional(Schema.String),
};
const entry = Schema.Struct({
  ...summary,
  tarball: Schema.String,
  sha256,
  publisher: Schema.optional(Schema.String),
});
const decodeCatalog = Schema.decodeUnknownSync(
  Schema.Struct({
    packages: Schema.Array(entry).check(Schema.isMaxLength(200)),
  }),
);
const decodeNpmSearch = Schema.decodeUnknownSync(
  Schema.Struct({
    objects: Schema.Array(
      Schema.Struct({
        package: Schema.Struct({
          ...summary,
          keywords: Schema.optional(Schema.Array(Schema.String)),
          publisher: Schema.optional(Schema.Struct({ username: Schema.String })),
        }),
      }),
    ),
  }),
);
const decodeNpmRelease = Schema.decodeUnknownSync(
  Schema.Struct({
    name: packageName,
    version: packageVersion,
    dist: Schema.Struct({ tarball: Schema.String, integrity: Schema.String }),
  }),
);
const validPackageName = Schema.is(packageName);
const validVersion = Schema.is(packageVersion);
type Fetch = (url: string, init: RequestInit) => Promise<Response>;

export function catalogUrl(value: string) {
  const url = URL.parse(value);
  if (
    !url ||
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.href.length > 2048
  ) {
    throw new Error("Provide an HTTPS catalog URL without credentials, query or fragment.");
  }
  return url.href;
}

function downloadUrl(value: string, source: string) {
  const url = URL.parse(value, source);
  if (
    !url ||
    url.protocol !== "https:" ||
    url.origin !== new URL(source).origin ||
    url.username ||
    url.password ||
    url.hash
  ) {
    throw new Error("Extension download must stay on the catalog origin.");
  }
  return url.href;
}

function listing(
  info: Pick<ExtensionPackage, "name" | "version"> & {
    description?: string | undefined;
    betterT3?: ExtensionManifest | undefined;
    preview?: string | undefined;
  },
  publisher: string | undefined,
  source: string,
  digest: string,
): ExtensionPackage {
  return {
    name: info.name,
    version: info.version,
    publisher: (publisher ?? info.name.split("/")[0]!).slice(0, 120),
    description: (info.description ?? "").slice(0, 512),
    source,
    digest,
    history: [info.version],
    manifest: info.betterT3 ?? {
      apiVersion: 1,
      title: info.name,
      entry: "",
      permissions: [],
      contributes: [],
      actions: [],
    },
    ...(info.preview ? { preview: info.preview.slice(0, 2048) } : {}),
  };
}

export class PackageCatalog {
  readonly #fetch: Fetch;

  constructor(transport?: Fetch) {
    // @effect-diagnostics-next-line globalFetch:off -- this adapter needs explicit redirect refusal and a bounded reader.
    this.#fetch = transport ?? ((url, init) => fetch(url, init));
  }

  async #download(url: string, limit: number) {
    try {
      const response = await this.#fetch(url, {
        signal: AbortSignal.timeout(12_000),
        redirect: "error",
        credentials: "omit",
      });
      if (
        !response.ok ||
        !response.body ||
        Number(response.headers.get("content-length")) > limit
      ) {
        await response.body?.cancel();
        throw new Error("Invalid response.");
      }
      const reader = response.body.getReader();
      const chunks: Uint8Array[] = [];
      let size = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) return Buffer.concat(chunks, size);
        size += value.byteLength;
        if (size > limit) {
          await reader.cancel();
          throw new Error("Response too large.");
        }
        chunks.push(value);
      }
    } catch {
      throw new Error("Extension download failed. Check the source, version and package size.");
    }
  }

  async #json<T>(url: string, decode: (value: unknown) => T) {
    const bytes = await this.#download(url, MAX_JSON_BYTES);
    try {
      return decode(JSON.parse(bytes.toString("utf8")));
    } catch {
      throw new Error("Invalid extension catalog data.");
    }
  }

  async #team(source: string) {
    const { packages } = await this.#json(catalogUrl(source), decodeCatalog);
    return packages.toSorted((a, b) => compareSemverVersions(b.version, a.version));
  }

  async #npm(name: string, version?: string) {
    if (!validPackageName(name) || (version !== undefined && !validVersion(version)))
      throw new Error("Expected an npm package name and an optional exact version.");
    const result = await this.#json(
      NPM + "/" + encodeURIComponent(name) + "/" + (version ?? "latest"),
      decodeNpmRelease,
    );
    if (result.name !== name || (version !== undefined && version !== result.version))
      throw new Error("npm returned a different package.");
    return result;
  }

  async search(
    query: string,
    sources: readonly string[],
    installed: readonly ExtensionPackage[],
    includeNpm = true,
  ) {
    const params = new URLSearchParams({ text: "keywords:" + KEYWORD + " " + query, size: "40" });
    const npm = includeNpm
      ? this.#json(NPM + "/-/v1/search?" + params.toString(), decodeNpmSearch).then(({ objects }) =>
          objects.flatMap(({ package: info }) =>
            info.keywords?.includes(KEYWORD)
              ? [listing(info, info.publisher?.username, "npm", "")]
              : [],
          ),
        )
      : Promise.resolve([]);
    const teams = sources.map(async (source) => {
      const packages = await this.#team(source);
      const byName = new Map<string, ExtensionPackage>();
      for (const row of packages) {
        const prior = byName.get(row.name);
        byName.set(
          row.name,
          prior
            ? { ...prior, history: [...prior.history, row.version] }
            : listing(row, row.publisher, source, row.sha256),
        );
      }
      return [...byName.values()];
    });
    const pages = await Promise.allSettled([npm, ...teams]);
    const entries = pages.flatMap((result) => (result.status === "fulfilled" ? result.value : []));
    // Search results are ranked and may omit an installed package.
    if (includeNpm && !query) {
      const missing = installed.filter(
        (item) =>
          item.source === "npm" &&
          !entries.some((hit) => hit.source === "npm" && hit.name === item.name),
      );
      for (let offset = 0; offset < missing.length; offset += 4) {
        const releases = await Promise.allSettled(
          missing.slice(offset, offset + 4).map((item) => this.#npm(item.name)),
        );
        for (const result of releases)
          if (result.status === "fulfilled")
            entries.push(listing(result.value, undefined, "npm", ""));
      }
    }
    return entries;
  }

  async download(
    name: string,
    version: string | undefined,
    source: string,
    sources: readonly string[],
  ) {
    if (source === "npm") {
      const release = await this.#npm(name, version);
      const bytes = await this.#download(downloadUrl(release.dist.tarball, NPM), MAX_ARCHIVE_BYTES);
      const expected = "sha512-" + NodeCrypto.createHash("sha512").update(bytes).digest("base64");
      if (release.dist.integrity !== expected) throw new Error("npm extension checksum mismatch.");
      return { bytes, version: release.version };
    }
    if (!sources.includes(source)) throw new Error("Unknown extension catalog.");
    const hit = (await this.#team(source)).find(
      (row) => row.name === name && (version === undefined || row.version === version),
    );
    if (!hit) throw new Error("Extension version missing from catalog.");
    const bytes = await this.#download(downloadUrl(hit.tarball, source), MAX_ARCHIVE_BYTES);
    if (digestOf(bytes) !== hit.sha256) throw new Error("Extension checksum mismatch.");
    return { bytes, version: hit.version };
  }
}
