// @effect-diagnostics nodeBuiltinImport:off -- Create the same gzip archive as a local package import without invoking npm.
import * as NodeUtil from "node:util";
import * as NodeZlib from "node:zlib";
import type { ExtensionPackage, GitExtensionSourceInput } from "@t3tools/contracts";
import {
  MAX_ARCHIVE_BYTES,
  MAX_ENTRIES,
  MAX_TAR_BYTES,
  packageName,
  packageVersion,
  safePath,
} from "@t3tools/shared/extensionArchive";
import { imageMimeTypeFromBytes } from "@t3tools/shared/image";
import { readImageDimensions } from "@t3tools/shared/imageDimensions";
import { compareSemverVersions } from "@t3tools/shared/semver";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import { packTar } from "modern-tar";
import { GitTransportError, type GitFile, type GitTransport } from "./GitTransport.ts";
import { inspectArchive } from "./PackageArchive.ts";

type Transport = Pick<GitTransport, "tree" | "read"> & Partial<Pick<GitTransport, "readMany">>;
type Source = GitExtensionSourceInput & { readonly id: string };
type Release = { item: ExtensionPackage; bytes: Uint8Array };
const gzip = NodeUtil.promisify(NodeZlib.gzip);
const epoch = DateTime.toDateUtc(DateTime.makeUnsafe(0));
const descriptorName = "extension.json";
const isTransportError = Schema.is(GitTransportError);
function readFailure(error: unknown): never {
  if (isTransportError(error)) throw error;
  throw new GitTransportError({ message: "Could not read the Git catalog snapshot." });
}
const MAX_DESCRIPTOR_BYTES = 64 * 1024;
const MAX_RELEASES = 200;
const MAX_CACHE_BYTES = 64 * 1024 * 1024;
const MAX_METADATA_BYTES = 1024 * 1024;
const MAX_IMAGES_BYTES = 512 * 1024;
const label = Schema.String.check(Schema.isMaxLength(512));
const decodeDescriptor = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      schemaVersion: Schema.Literal(1),
      name: packageName,
      title: Schema.optionalKey(label),
      description: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(2048))),
      publisher: Schema.optionalKey(label),
      category: Schema.optionalKey(label),
      tags: Schema.optionalKey(Schema.Array(label).check(Schema.isMaxLength(32))),
      homepage: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(2048))),
      icon: Schema.optionalKey(label),
      preview: Schema.optionalKey(label),
      // Validate each version separately so a broken archive does not hide other releases.
      versions: Schema.optionalKey(
        Schema.Array(Schema.Unknown).check(Schema.isMinLength(1), Schema.isMaxLength(50)),
      ),
    }),
  ),
);
const decodeVersion = Schema.decodeUnknownSync(
  Schema.Struct({
    version: packageVersion,
    archive: Schema.String.check(Schema.isMaxLength(1024), Schema.isPattern(/\.tgz$/iu)),
    sha256: Schema.optionalKey(Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/iu))),
    changelog: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(4096))),
  }),
);

function pathWithinFolder(path: string) {
  const relative = safePath(path);
  if (relative.split("/").some((part) => part.toLowerCase() === ".git"))
    throw new Error("Invalid Git package path.");
  return relative;
}

function regular(file: GitFile | undefined, limit: number) {
  if (
    !file ||
    (file.mode !== "100644" && file.mode !== "100755") ||
    file.size < 0 ||
    file.size > limit
  ) {
    throw new Error("Expected a regular file within the size limit.");
  }
  return file;
}

// Attribute each file to the closest descriptor. A nested extension never becomes part of its parent.
function packageFolders(tree: readonly GitFile[], directory: string | undefined) {
  const prefix = directory ? pathWithinFolder(directory) + "/" : "";
  const folders = new Map<string, Map<string, GitFile>>();
  for (const { path } of tree) {
    if (
      path.startsWith(prefix) &&
      (path === descriptorName || path.endsWith("/" + descriptorName))
    ) {
      folders.set(path.slice(0, -descriptorName.length), new Map());
    }
  }
  for (const file of tree) {
    if (!file.path.startsWith(prefix)) continue;
    let end = file.path.lastIndexOf("/") + 1;
    while (end >= prefix.length) {
      const owner = folders.get(file.path.slice(0, end));
      if (owner) {
        owner.set(file.path.slice(end), file);
        break;
      }
      if (end <= 1) break;
      end = file.path.lastIndexOf("/", end - 2) + 1;
    }
  }
  return folders;
}

function homepage(value: string | undefined) {
  if (!value) return undefined;
  const url = URL.parse(value);
  if (!url || url.protocol !== "https:" || url.username || url.password)
    throw new Error("Invalid extension homepage.");
  return url.href;
}

function image(bytes: Uint8Array) {
  const type = imageMimeTypeFromBytes(bytes);
  const size = readImageDimensions(bytes);
  if (!size || size.width > 4096 || size.height > 4096 || !type || type === "image/gif")
    throw new Error("Invalid catalog image.");
  return "data:" + type + ";base64," + Buffer.from(bytes).toString("base64");
}

async function directArchive(
  files: Map<string, GitFile>,
  readMany: (files: GitFile[]) => Promise<Uint8Array[]>,
) {
  const names = [...files.keys()].filter((name) => name !== descriptorName).sort();
  if (names.length > MAX_ENTRIES || !files.has("package.json"))
    throw new Error("Invalid package folder.");
  let total = 1024;
  const entries = names.map((name) => {
    const file = regular(files.get(pathWithinFolder(name)), MAX_TAR_BYTES);
    total += 512 + Math.ceil(file.size / 512) * 512;
    if (total > MAX_TAR_BYTES) throw new Error("Package folder too large.");
    return file;
  });
  const data = await readMany(entries);
  const tar = await packTar(
    entries.map((file, i) => ({
      header: {
        name: "package/" + names[i],
        type: "file" as const,
        size: file.size,
        mtime: epoch,
        mode: file.mode === "100755" ? 0o755 : 0o644,
      },
      body: data[i]!,
    })),
  );
  if (tar.byteLength > MAX_TAR_BYTES) throw new Error("Package folder too large.");
  return gzip(tar);
}

export async function readGitPackages(transport: Transport, source: Source, commit: string) {
  const folders = packageFolders(await transport.tree(source.id, commit), source.directory);
  const warnings: string[] = [];
  if (!folders.size)
    warnings.push(
      "No extension.json descriptors found. Check the Git branch and catalog directory.",
    );
  const releases = new Map<string, Map<string, Release | null>>();
  let archiveBytes = 0;
  let remainingReads = 128 * 1024 * 1024;
  let attempts = 0;
  const warn = (path: string, message: string) => {
    if (warnings.length < 50)
      warnings.push(path.replace(/\p{Cc}/gu, "").slice(0, 200) + ": " + message);
  };
  // A failed object read means the snapshot is incomplete. Do not publish it over the last good cache.
  const read = async (file: GitFile, limit: number) => {
    remainingReads -= file.size;
    if (remainingReads < 0) throw new Error("Catalog read size limit exceeded.");
    return transport.read(source.id, commit, file, limit).catch(readFailure);
  };
  const readMany = async (files: GitFile[]) => {
    if (transport.readMany) {
      for (const file of files) remainingReads -= file.size;
      if (remainingReads < 0) throw new Error("Catalog read size limit exceeded.");
      return transport.readMany(source.id, commit, files, MAX_TAR_BYTES).catch(readFailure);
    }
    const bytes: Uint8Array[] = [];
    for (const file of files) bytes.push(await read(file, MAX_TAR_BYTES));
    return bytes;
  };
  for (const [folder, files] of folders) {
    const path = folder + descriptorName;
    if (attempts >= MAX_RELEASES || remainingReads < 0) {
      warn(path, "Catalog size limit reached.");
      break;
    }
    let metadata;
    try {
      pathWithinFolder(path);
      const raw = await read(
        regular(files.get(descriptorName), MAX_DESCRIPTOR_BYTES),
        MAX_DESCRIPTOR_BYTES,
      );
      const data = decodeDescriptor(new TextDecoder("utf-8", { fatal: true }).decode(raw));
      const url = homepage(data.homepage);
      const asset = async (name: string | undefined, max: number) => {
        if (name === undefined) return undefined;
        const file = files.get(pathWithinFolder(name));
        if (!file || file.size > max) {
          warn(path, "Missing or oversized image.");
          return undefined;
        }
        const bytes = await read(regular(file, max), max);
        try {
          return image(bytes);
        } catch {
          warn(path, "Unsupported image.");
          return undefined;
        }
      };
      const icon = await asset(data.icon, 32 * 1024);
      const previewImage = await asset(data.preview, 192 * 1024);
      metadata = {
        data,
        git: {
          label: source.label,
          url: source.url,
          commit,
          path,
          tags: [...new Set((data.tags ?? []).map((t) => t.trim()).filter(Boolean))],
          ...(data.description ? { description: data.description } : {}),
          ...(data.publisher ? { publisher: data.publisher } : {}),
          ...(data.category ? { category: data.category } : {}),
          ...(url ? { homepage: url } : {}),
          ...(icon ? { icon } : {}),
          ...(previewImage ? { previewImage } : {}),
        },
      };
    } catch (error) {
      if (isTransportError(error)) throw error;
      attempts++;
      warn(path, "Invalid extension descriptor or resource path.");
      continue;
    }
    const { data, git } = metadata;
    const versions = data.versions ?? [undefined];
    for (const row of versions) {
      if (++attempts > MAX_RELEASES) {
        warn(path, "Catalog release limit reached.");
        break;
      }
      try {
        const version = row === undefined ? undefined : decodeVersion(row);
        const bytes = version
          ? await read(
              regular(files.get(pathWithinFolder(version.archive)), MAX_ARCHIVE_BYTES),
              MAX_ARCHIVE_BYTES,
            )
          : await directArchive(files, readMany);
        const { item } = await inspectArchive(bytes, "git:" + source.id);
        if (
          item.name !== data.name ||
          (version &&
            (item.version !== version.version ||
              (version.sha256 && item.digest !== version.sha256.toLowerCase())))
        ) {
          warn(path, "Package identity or checksum mismatch.");
          continue;
        }
        const group = releases.get(item.name) ?? new Map<string, Release | null>();
        releases.set(item.name, group);
        if (group.has(item.version)) {
          archiveBytes -= group.get(item.version)?.bytes.byteLength ?? 0;
          group.set(item.version, null);
          warn(path, "Duplicate package version " + item.version + ".");
          continue;
        }
        if (archiveBytes + bytes.byteLength > MAX_CACHE_BYTES) {
          warn(path, "Archive cache limit reached.");
          continue;
        }
        archiveBytes += bytes.byteLength;
        group.set(item.version, {
          bytes,
          item: {
            ...item,
            git: {
              ...git,
              title: data.title?.trim() || item.manifest.title,
              ...(version?.changelog ? { changelog: version.changelog } : {}),
            },
          },
        });
      } catch (error) {
        if (isTransportError(error)) throw error;
        warn(path, "Invalid release, package manifest or archive.");
      }
    }
  }
  const packages: Release[] = [];
  let metadataBytes = 2;
  let imageBytes = 0;
  for (const group of releases.values()) {
    const ordered = [...group.values()]
      .filter((r) => r !== null)
      .sort((a, b) => compareSemverVersions(b.item.version, a.item.version));
    const history = ordered.map(({ item }) => item.version);
    const retained: string[] = [];
    for (const release of ordered) {
      const item = { ...release.item, history };
      const images = (item.git?.icon?.length ?? 0) + (item.git?.previewImage?.length ?? 0);
      const separator = packages.length ? 1 : 0;
      let size = Buffer.byteLength(JSON.stringify(item)) + separator;
      if (
        item.git &&
        images > 0 &&
        (imageBytes + images > MAX_IMAGES_BYTES || metadataBytes + size > MAX_METADATA_BYTES)
      ) {
        const { icon: _icon, previewImage: _preview, ...withoutImages } = item.git;
        item.git = withoutImages;
        size = Buffer.byteLength(JSON.stringify(item)) + separator;
        warn(item.git.path, "Catalog image budget reached.");
      } else imageBytes += images;
      if (metadataBytes + size > MAX_METADATA_BYTES) {
        warn(item.name, "Catalog metadata budget reached.");
        continue;
      }
      metadataBytes += size;
      retained.push(item.version);
      packages.push({ item: { ...item, history: retained }, bytes: release.bytes });
    }
  }
  return { packages, warnings };
}
