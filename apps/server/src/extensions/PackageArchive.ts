// @effect-diagnostics nodeBuiltinImport:off - Node adapter for the trusted extension worker's package files.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";
import * as NodeZlib from "node:zlib";
import type { ExtensionPackage } from "@t3tools/contracts";
import {
  digestOf,
  inspectExtensionTar,
  MAX_ARCHIVE_BYTES,
  MAX_ENTRIES,
  MAX_TAR_BYTES,
  safePath,
} from "@t3tools/shared/extensionArchive";

const gunzip = NodeUtil.promisify(NodeZlib.gunzip);
export async function inspectArchive(archive: Uint8Array, source: string) {
  if (!archive.byteLength || archive.byteLength > MAX_ARCHIVE_BYTES)
    throw new Error("Invalid extension archive size.");
  const tar = await gunzip(archive, { maxOutputLength: MAX_TAR_BYTES }).catch(() => {
    throw new Error("Invalid or oversized extension archive.");
  });
  return inspectExtensionTar(tar, archive, source);
}

export async function extract(
  directory: string,
  archive: Uint8Array,
  files: ReadonlyMap<string, Uint8Array>,
) {
  await NodeFSP.writeFile(NodePath.join(directory, "package.tgz"), archive, {
    flag: "wx",
    mode: 0o600,
  });
  for (const [file, data] of files) {
    const path = NodePath.join(directory, "package", file);
    await NodeFSP.mkdir(NodePath.dirname(path), { recursive: true, mode: 0o700 });
    await NodeFSP.writeFile(path, data, { flag: "wx", mode: 0o600 });
  }
}

export async function verifyRelease(directory: string, item: ExtensionPackage) {
  if (!(await NodeFSP.lstat(directory)).isDirectory()) throw new Error("Invalid extension folder.");
  const archivePath = NodePath.join(directory, "package.tgz");
  const metadata = await NodeFSP.lstat(archivePath);
  if (!metadata.isFile() || metadata.size > MAX_ARCHIVE_BYTES)
    throw new Error("Invalid extension archive.");
  const archive = await NodeFSP.readFile(archivePath);
  if (digestOf(archive) !== item.digest) throw new Error("Extension archive checksum changed.");
  const unpacked = await inspectArchive(archive, item.source);
  if (
    unpacked.item.name !== item.name ||
    unpacked.item.version !== item.version ||
    unpacked.item.publisher !== item.publisher ||
    unpacked.item.description !== item.description ||
    unpacked.item.preview !== item.preview ||
    !NodeUtil.isDeepStrictEqual(unpacked.item.manifest, item.manifest)
  )
    throw new Error("Extension manifest changed.");
  // Check the whole tree: an extra index.js or package.json can change Node's module resolution.
  let count = 0;
  const visit = async (path: string, prefix: string): Promise<void> => {
    if (!(await NodeFSP.lstat(path)).isDirectory()) throw new Error("Invalid extension directory.");
    for (const file of await NodeFSP.readdir(path, { withFileTypes: true })) {
      if (++count > MAX_ENTRIES) throw new Error("Too many installed files.");
      const name = safePath(prefix + file.name);
      const child = NodePath.join(path, file.name);
      if (file.isDirectory()) {
        await visit(child, name + "/");
        continue;
      }
      const expected = unpacked.files.get(name);
      const stat = await NodeFSP.lstat(child);
      if (
        !expected ||
        !stat.isFile() ||
        stat.nlink !== 1 ||
        stat.size !== expected.byteLength ||
        !(await NodeFSP.readFile(child)).equals(expected)
      )
        throw new Error("Installed extension files changed.");
      unpacked.files.delete(name);
    }
  };
  const path = NodePath.join(directory, "package");
  await visit(path, "");
  if (unpacked.files.size) throw new Error("Installed extension files are missing.");
  return NodePath.join(path, unpacked.entry);
}
