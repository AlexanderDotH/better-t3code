// @effect-diagnostics nodeBuiltinImport:off -- Build local npm package fixtures in memory.
import * as NodeZlib from "node:zlib";
import { expect, it } from "@effect/vitest";
import { digestOf } from "@t3tools/shared/extensionArchive";
import { packTar } from "modern-tar";
import { readGitPackages } from "./GitPackages.ts";
import type { GitFile } from "./GitTransport.ts";
import { inspectArchive } from "./PackageArchive.ts";

const source = {
  id: "store",
  label: "Team",
  url: "git@example.test:demo/catalog.git",
  autoSync: true,
  paused: false,
  directory: "packages",
};
const commit = "a".repeat(40);
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64",
);
function git(files: Record<string, string | Uint8Array>, modes: Record<string, string> = {}) {
  const tree = Object.entries(files).map(([path, value]) => ({
    path,
    mode: modes[path] ?? "100644",
    size: Buffer.byteLength(value),
    oid: "b".repeat(40),
  }));
  const reads: string[] = [];
  const read = async (id: string, rev: string, file: GitFile, max: number) => {
    if (id !== source.id || rev !== commit || max < file.size)
      throw new Error("Unpinned or excessive read");
    reads.push(file.path);
    const value = files[file.path]!;
    return typeof value === "string" ? Buffer.from(value) : value;
  };
  return {
    reads,
    tree: async () => tree,
    read,
    readMany: async (id: string, rev: string, selected: readonly GitFile[], max: number) =>
      Promise.all(selected.map((file) => read(id, rev, file, max))),
  };
}

function descriptor(name: string, fields: Record<string, unknown> = {}) {
  return JSON.stringify({ schemaVersion: 1, name, ...fields });
}
function manifest(name: string, version = "1.0.0") {
  return JSON.stringify({
    name,
    version,
    author: "Original author",
    description: "Package description",
    scripts: { install: "exit 1" },
    betterT3: {
      apiVersion: 1,
      title: "Real title",
      entry: "index.js",
      permissions: ["Run CLI"],
      actions: [],
      contributes: ["chat.header"],
    },
  });
}
async function archive(name: string, version: string) {
  const files = [
    ["package.json", manifest(name, version)],
    ["index.js", "throw new Error('never import')"],
  ] as const;
  return NodeZlib.gzipSync(
    await packTar(
      files.map(([path, body]) => ({
        header: { name: "package/" + path, size: Buffer.byteLength(body) },
        body,
      })),
    ),
  );
}
it("packs direct folders deterministically, confines reads to each extension and keeps the original manifest", async () => {
  const files = {
    "private/extension.json": descriptor("hidden"),
    "packages/team/tool/extension.json": descriptor("tool", {
      title: "Catalog title",
      description: "Catalog text",
      publisher: "Catalog author",
      tags: ["dev", "dev"],
      category: "Work",
      icon: "icon.png",
      preview: "preview.webp",
      permissions: [],
      homepage: "https://team.example/docs",
    }),
    "packages/team/tool/package.json": manifest("tool"),
    "packages/team/tool/index.js": "throw new Error('metadata must never load this')",
    "packages/team/tool/icon.png": png,
    "packages/team/tool/preview.webp": "<svg></svg>",
    "packages/team/tool/view/page.html": "<p>Ready</p>",
    "packages/team/tool/other/extension.json": descriptor("other"),
    "packages/team/tool/other/index.js": "export default function(){}",
    "packages/team/tool/other/package.json": manifest("other"),
  };
  const repo = git(files);
  const { packages, warnings } = await readGitPackages(repo, source, commit);
  expect(repo.reads).not.toContain("private/extension.json");
  expect(packages).toHaveLength(2);
  expect(warnings).toHaveLength(1);
  const result = packages.find((p) => p.item.name === "tool")!;
  expect(result.item).toMatchObject({
    name: "tool",
    digest: digestOf(result.bytes),
    source: "git:store",
    publisher: "Original author",
    description: "Package description",
    manifest: { title: "Real title", permissions: ["Run CLI"] },
    git: {
      label: "Team",
      path: "packages/team/tool/extension.json",
      commit,
      category: "Work",
      tags: ["dev"],
      title: "Catalog title",
      description: "Catalog text",
      publisher: "Catalog author",
      icon: "data:image/png;base64," + png.toString("base64"),
    },
  });
  expect(result.item.git?.previewImage).toBeUndefined();
  expect([...(await inspectArchive(result.bytes, "git:store")).files.keys()]).toEqual([
    "icon.png",
    "index.js",
    "package.json",
    "preview.webp",
    "view/page.html",
  ]);
  const next = await readGitPackages(
    git(Object.fromEntries(Object.entries(files).toReversed())),
    source,
    commit,
  );
  expect(next.packages.find((p) => p.item.name === "tool")?.item.digest).toBe(result.item.digest);
});

it("uses the reviewed release bytes and isolates malformed, duplicate and tampered catalog entries", async () => {
  const one = await archive("tool", "1.0.0"),
    two = await archive("tool", "2.0.0"),
    three = await archive("tool", "3.0.0");
  const repo = git({
    "packages/broken/extension.json": "{",
    "packages/other/extension.json": descriptor("wrong-name", {
      versions: [{ version: "1.0.0", archive: "one.tgz" }],
    }),
    "packages/other/one.tgz": one,
    "packages/tools/extension.json": descriptor("tool", {
      versions: [
        { version: "1.0.0", archive: "one.tgz" },
        { version: "2.0.0", archive: "two.tgz", sha256: digestOf(two), changelog: "Updated" },
        { version: "3.0.0", archive: "three.tgz", sha256: digestOf(two) },
        { version: "bad", archive: "one.tgz" },
        { version: "4.0.0", archive: "three.tgz" },
        { version: "5.0.0", archive: "bad.tgz" },
        { version: "6.0.0", archive: "../other/one.tgz" },
      ],
    }),
    "packages/tools/one.tgz": one,
    "packages/tools/two.tgz": two,
    "packages/tools/three.tgz": three,
    "packages/tools/bad.tgz": "invalid",
    "packages/dup/extension.json": descriptor("tool", {
      versions: [
        { version: "3.0.0", archive: "three.tgz" },
        { version: "3.0.0", archive: "three.tgz" },
      ],
    }),
    "packages/dup/three.tgz": three,
  });
  const { packages, warnings } = await readGitPackages(repo, source, commit);
  expect(packages.map((r) => r.item.version)).toEqual(["2.0.0", "1.0.0"]);
  expect(packages[0]?.item).toMatchObject({
    history: ["2.0.0", "1.0.0"],
    git: { changelog: "Updated" },
  });
  expect(packages[0]?.bytes).toEqual(two);
  expect(warnings).toHaveLength(8);
});

it("never loads links, submodules or parent paths and preserves transport failures for the cache", async () => {
  const files = {
    "packages/a/extension.json": descriptor("tool"),
    "packages/a/package.json": manifest("tool"),
    "packages/a/index.js": "export default () => ({})",
  };
  for (const mode of ["120000", "160000"]) {
    const repo = git(files, { "packages/a/index.js": mode });
    expect((await readGitPackages(repo, source, commit)).packages).toEqual([]);
    expect(repo.reads).not.toContain("packages/a/index.js");
  }
  const repo = git({
    ...files,
    "packages/a/extension.json": descriptor("tool", { icon: "../hidden.png" }),
    "packages/hidden.png": png,
  });
  expect((await readGitPackages(repo, source, commit)).packages).toEqual([]);
  expect(repo.reads).not.toContain("packages/hidden.png");
  await expect(
    readGitPackages(
      {
        ...repo,
        read: async () => {
          throw new Error("private diagnostic");
        },
      },
      source,
      commit,
    ),
  ).rejects.toThrow("Git catalog snapshot");
});
