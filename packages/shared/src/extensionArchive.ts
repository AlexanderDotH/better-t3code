import { sha256 } from "@noble/hashes/sha2";
import * as Hex from "effect/encoding/Hex";
import { ExtensionManifest, type ExtensionPackage } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { unpackTar } from "modern-tar";

export const MAX_ARCHIVE_BYTES = 7_864_320;
export const MAX_TAR_BYTES = 32 * 1024 * 1024;
export const MAX_ENTRIES = 4096;

const unsafeName = /[\\:\p{Cc}<>|"?*]|[. ]$|^(?:aux|con|prn|nul|com\d|lpt\d)(?:\.|$)/iu;
export const packageName = Schema.String.check(
  Schema.isMaxLength(214),
  Schema.isPattern(/^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/),
);
export const packageVersion = Schema.String.check(
  Schema.isMaxLength(100),
  Schema.isPattern(/^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?(?:\+[a-zA-Z0-9.-]+)?$/),
);
const decodePackage = Schema.decodeUnknownSync(
  Schema.Struct({
    name: packageName,
    version: packageVersion,
    description: Schema.optional(Schema.String),
    author: Schema.optional(Schema.Union([Schema.String, Schema.Struct({ name: Schema.String })])),
    betterT3: Schema.Struct({
      ...ExtensionManifest.fields,
      preview: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(2048))),
    }),
  }),
);

export function safePath(path: string) {
  const segments = path.split("/");
  if (
    path.length > 1024 ||
    segments.length > 48 ||
    segments.some((segment) => !segment || unsafeName.test(segment))
  ) {
    throw new Error("Unsafe extension file path.");
  }
  return path;
}

export function digestOf(data: Uint8Array) {
  return Hex.encode(sha256(data));
}

export async function inspectExtensionTar(
  tar: Uint8Array<ArrayBuffer>,
  archive: Uint8Array,
  source: string,
) {
  if (tar.byteLength > MAX_TAR_BYTES) throw new Error("Extension package too large.");
  const files = new Map<string, Uint8Array>();
  const seen = new Set<string>();
  const directories = new Set<string>();
  let count = 0;
  try {
    const entries = await unpackTar(tar, {
      strict: true,
      filter(header) {
        if (
          ++count > MAX_ENTRIES ||
          (header.type !== "file" && header.type !== "directory") ||
          !header.name.startsWith("package/") ||
          header.linkname ||
          header.size > MAX_TAR_BYTES
        ) {
          throw new Error("Unsafe extension archive entry.");
        }
        if (header.type === "directory" && header.name !== "package/")
          safePath(header.name.slice("package/".length).replace(/\/$/, ""));
        return header.type === "file";
      },
    });
    for (const { header, data } of entries) {
      const file = safePath(header.name.slice("package/".length));
      const canonical = file.normalize("NFC").toLowerCase();
      if (!data || seen.has(canonical)) throw new Error("Duplicate extension file.");
      seen.add(canonical);
      // A tiny file can otherwise make dozens of directories outside the archive entry budget.
      for (let slash = file.indexOf("/"); slash !== -1; slash = file.indexOf("/", slash + 1)) {
        directories.add(file.slice(0, slash));
      }
      if (directories.size + seen.size > MAX_ENTRIES) throw new Error("Too many extension files.");
      files.set(file, data);
    }
  } catch {
    throw new Error(
      "Expected a valid npm .tgz archive without links, unsafe paths or oversized files.",
    );
  }
  const metadata = files.get("package.json");
  if (!metadata || metadata.byteLength > 128 * 1024)
    throw new Error("Missing or oversized extension package.json.");
  const manifest = (() => {
    try {
      return decodePackage(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(metadata)));
    } catch {
      throw new Error("This package does not declare a compatible betterT3 extension.");
    }
  })();
  const { preview, ...contribution } = manifest.betterT3;
  const entry = safePath(contribution.entry.replace(/^\.\//, ""));
  if (!files.has(entry) || !/\.[cm]?js$/u.test(entry))
    throw new Error("Missing extension JavaScript entry point.");
  if (
    !contribution.title.trim() ||
    contribution.actions.length > 128 ||
    contribution.permissions.length > 64 ||
    contribution.contributes.length > 64
  ) {
    throw new Error("Invalid extension title or number of contributions.");
  }
  const actions = contribution.actions.map((action) => action.id);
  if (actions.some((id) => !id.trim()) || new Set(actions).size !== actions.length) {
    throw new Error("Missing or duplicate extension action.");
  }
  const author = typeof manifest.author === "string" ? manifest.author : manifest.author?.name;
  const item: ExtensionPackage = {
    name: manifest.name,
    version: manifest.version,
    publisher: (author?.split("<")[0]?.trim() || manifest.name.split("/")[0]!).slice(0, 120),
    description: (manifest.description || manifest.betterT3.title).slice(0, 512),
    digest: digestOf(archive),
    source,
    manifest: contribution,
    ...(preview ? { preview } : {}),
    history: [manifest.version],
  };
  return { files, item, entry };
}
