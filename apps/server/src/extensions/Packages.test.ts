// @effect-diagnostics nodeBuiltinImport:off - Exercise a real package tree, including symlinks, with isolated fixtures.
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeZlib from "node:zlib";
import { expect, it } from "@effect/vitest";
import { packTar, type TarEntry } from "modern-tar";
import { GitExtensionCatalog } from "./GitExtensionCatalog.ts";
import { inspectArchive } from "./PackageArchive.ts";
import { ExtensionPackages } from "./Packages.ts";

const name = "@fixture/test-extension";
const entry = "dist/index.mjs";
const makeFile = (path: string, body: string): TarEntry => ({
  header: { name: "package/" + path, type: "file", size: Buffer.byteLength(body) },
  body,
});
const archive = async (version = "1.0.0", extra: readonly TarEntry[] = [], main = entry) => {
  const manifest = JSON.stringify({
    name,
    version,
    scripts: { postinstall: "exit 1" },
    betterT3: {
      apiVersion: 1,
      title: "Fixture",
      entry: main,
      permissions: ["files"],
      contributes: ["chat.header"],
      actions: [],
      preview: "Test",
    },
  });
  return NodeZlib.gzipSync(
    await packTar([
      makeFile("package.json", manifest),
      makeFile(entry, 'throw new Error("Installer must never evaluate this package")'),
      ...extra,
    ]),
  );
};
async function fixture() {
  const root = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "extension-test-"));
  return { root, [Symbol.asyncDispose]: () => NodeFSP.rm(root, { recursive: true, force: true }) };
}

it("preserves uninstall and changes the trusted digest on an update without running extension code", async () => {
  await using temp = await fixture();
  const store = new ExtensionPackages(temp.root);
  expect(await store.list()).toEqual([]);
  const initial = (await archive()).toString("base64");
  const original = await store.install({ archive: initial });
  expect(original).toMatchObject({ name, source: "local", preview: "Test" });
  const candidate = (await archive("2.0.0")).toString("base64");
  await expect(store.install({ archive: candidate, digest: original!.digest })).rejects.toThrow(
    "reviewed package",
  );
  expect(await store.list()).toEqual([original]);
  const updated = await store.install({ archive: candidate });
  expect(updated.history).toEqual(["2.0.0", "1.0.0"]);
  const restart = new ExtensionPackages(temp.root);
  await expect(restart.verify(name, original!.digest)).rejects.toThrow("no longer installed");
  const path = await restart.verify(name, updated.digest);
  await NodeFSP.writeFile(NodePath.join(NodePath.dirname(path), "unexpected.js"), "added");
  await expect(restart.verify(name, updated.digest)).rejects.toThrow("changed");
  await restart.uninstall(name);
  const reopened = new ExtensionPackages(temp.root);
  expect(await reopened.list()).toEqual([]);
  const restored = await reopened.install({ archive: initial, name });
  expect(restored.digest).toBe(original!.digest);
  await NodeFSP.writeFile(await reopened.verify(name, restored.digest), "changed");
  await expect(reopened.verify(name, restored.digest)).rejects.toThrow("changed");
});

it("retires only unapproved packages seeded by older builds", async () => {
  await using temp = await fixture();
  const store = new ExtensionPackages(temp.root);
  const installed = await store.install({ archive: (await archive()).toString("base64") });
  const path = NodePath.join(temp.root, "package-store", "registry.json");
  const state = JSON.parse(await NodeFSP.readFile(path, "utf8"));
  state.installed[0].item.source = "bundled";
  await NodeFSP.writeFile(path, JSON.stringify(state));
  const trusted = new ExtensionPackages(temp.root, {
    trusted: (item) => item.digest === installed.digest,
  });
  expect((await trusted.list())[0]?.name).toBe(name);
  const unapproved = new ExtensionPackages(temp.root);
  expect(await unapproved.list()).toEqual([]);
  expect(await new ExtensionPackages(temp.root).list()).toEqual([]);
  await expect(unapproved.install({ source: "bundled", name })).rejects.toThrow();
});

it("rejects escaping paths, links, duplicate files, invalid entries and an oversized payload before publishing", async () => {
  await using temp = await fixture();
  const store = new ExtensionPackages(temp.root);
  const original = await store.install({ archive: (await archive()).toString("base64") });
  for (const payload of [
    await archive("2.0.0", [makeFile("../evil", "a")]),
    await archive("2.0.0", [makeFile("..\\evil", "b")]),
    await archive("2.0.0", [makeFile("PACKAGE.JSON", "{}")]),
    await archive("2.0.0", [
      { header: { name: "package/link", type: "symlink", size: 0, linkname: "../outside" } },
    ]),
    await archive("2.0.0", [], "../main.js"),
    NodeZlib.gzipSync(Buffer.alloc(32 * 1024 * 1024 + 1)),
  ]) {
    await expect(store.install({ archive: payload.toString("base64") })).rejects.toThrow();
  }
  expect(await store.list()).toEqual([original]);
  expect(await store.verify(name, original!.digest)).toMatch(/index\.mjs$/);
});

it("resolves exact npm and team releases, checks hashes and refuses credentials and cross-origin downloads", async () => {
  await using temp = await fixture();
  const npm = "https://registry.npmjs.org";
  const source = "https://team.example/catalog.json";
  const teamBytes = await archive();
  const npmBytes = await archive("2.0.0");
  const sha256 = NodeCrypto.createHash("sha256").update(teamBytes).digest("hex");
  let integrity = "incorrect";
  let tarball = "https://other.example/extension.tgz";
  const store = new ExtensionPackages(temp.root, {
    fetch: async (url, init) => {
      expect(init).toMatchObject({ redirect: "error", credentials: "omit" });
      if (url === source)
        return Response.json({ packages: [{ name, version: "1.0.0", tarball, sha256 }] });
      if (url === "https://team.example/extension.tgz")
        return new Response(new Uint8Array(teamBytes));
      if (url.startsWith(npm + "/-/v1/search?")) {
        expect(new URL(url).searchParams.get("text")).toContain("keywords:better-t3-extension");
        return Response.json({
          objects: [{ package: { name, version: "2.0.0", keywords: ["better-t3-extension"] } }],
        });
      }
      if (url === npm + "/" + encodeURIComponent(name) + "/2.0.0")
        return Response.json({
          name,
          version: "2.0.0",
          dist: { tarball: npm + "/extension.tgz", integrity },
        });
      if (url === npm + "/extension.tgz") return new Response(new Uint8Array(npmBytes));
      return new Response(null, { status: 404 });
    },
  });
  await expect(store.setSources(["https://name:secret@team.example/catalog"])).rejects.toThrow(
    "credentials",
  );
  await expect(store.install({ name, source })).rejects.toThrow("Unknown");
  await store.setSources([source]);
  expect((await store.search("")).map((hit) => hit.source)).toEqual(["npm", source]);
  await expect(store.install({ name, source })).rejects.toThrow("origin");
  tarball = "extension.tgz";
  expect((await store.install({ name, source })).digest).toBe(sha256);
  const update = { name, source: "npm", version: "2.0.0" };
  await expect(store.install(update)).rejects.toThrow("checksum");
  expect((await store.list())[0]?.version).toBe("1.0.0");
  integrity = "sha512-" + NodeCrypto.createHash("sha512").update(npmBytes).digest("base64");
  await expect(store.install(update)).rejects.toThrow("change of package source");
  expect((await store.install({ ...update, replaceSource: source })).history).toEqual(["2.0.0"]);
});

it("keeps private Git searches off npm and pins downloads and updates to the reviewed source", async () => {
  await using temp = await fixture();
  const calls: string[] = [];
  const git = new GitExtensionCatalog(temp.root, () => {});
  const testSource = async (label: string, version: string) => {
    const bytes = await archive(version);
    const { item } = await inspectArchive(bytes, "git:" + label);
    return {
      bytes,
      item: {
        ...item,
        git: {
          label,
          url: "https://example.org/" + label,
          commit: "a".repeat(40),
          path: "pkg/extension.json",
          title: "Review",
          category: "Engineering",
          tags: ["private-tools"],
        },
      },
    };
  };
  const first = await testSource("Finance", "1.0.0");
  const other = await testSource("Operations", "3.0.0");
  const newer = await testSource("Finance", "2.0.0");
  let rows = [first, other];
  git.sources = async () =>
    rows.map(({ item }) => ({
      id: item.git.label,
      label: item.git.label,
      url: item.git.url,
      autoSync: true,
      paused: false,
      count: 1,
      syncing: false,
      warnings: [],
    }));
  git.list = async () => rows.map((row) => row.item);
  git.download = async (pkg) => rows.find((row) => row.item.digest === pkg.digest)!.bytes;
  const store = new ExtensionPackages(temp.root, {
    git,
    fetch: async (url) => {
      calls.push(url);
      return Response.json({ objects: [] });
    },
  });
  const install = (pkg: typeof first.item) => ({
    source: pkg.source,
    name: pkg.name,
    version: pkg.version,
    digest: pkg.digest,
    commit: pkg.git.commit,
  });
  expect((await store.search("finance private-tools")).map((hit) => hit.source)).toEqual([
    "git:Finance",
  ]);
  expect(await store.search("review", false)).toHaveLength(2);
  expect(calls).toEqual([]);
  await store.search("anything", true);
  expect(calls).toHaveLength(1);
  await expect(store.install({ ...install(first.item), commit: "b".repeat(40) })).rejects.toThrow(
    "changed",
  );
  const installed = await store.install(install(first.item));
  await store.verify(installed.name, installed.digest);
  expect((await store.list())[0]?.update).toBeUndefined();
  rows = [other, newer, first];
  expect((await store.list())[0]?.update).toBe("2.0.0");
  await expect(store.install(install(other.item))).rejects.toThrow("source");
  await store.install({ ...install(other.item), replaceSource: first.item.source });
  rows = [];
  expect((await store.list())[0]?.source).toBe(other.item.source);
  await store.verify(other.item.name, other.item.digest);
  await expect(store.install(install(other.item))).rejects.toThrow("changed");
  git.close();
});
