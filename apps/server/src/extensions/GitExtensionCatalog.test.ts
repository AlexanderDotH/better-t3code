// @effect-diagnostics nodeBuiltinImport:off -- Verify real archive persistence and cleanup in disposable directories.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import type { GitExtensionSourceInput } from "@t3tools/contracts";
import { digestOf } from "@t3tools/shared/extensionArchive";
import { expect, it } from "@effect/vitest";
import { GitExtensionCatalog } from "./GitExtensionCatalog.ts";
import { type GitFile, GitTransportError } from "./GitTransport.ts";

const first = { label: "Team A", url: "git@git.example:work/a.git", autoSync: true, paused: false };
const second = { ...first, label: "Team B", url: "https://other.example/team/catalog.git" };
const initial = "1".repeat(40);
const changed = "2".repeat(40);

function files(rev: string): Record<string, string> {
  return {
    "app/extension.json": JSON.stringify({ name: "demo", schemaVersion: 1 }),
    "app/package.json": JSON.stringify({
      name: "demo",
      version: rev === initial ? "1.0.0" : "1.0.1",
      betterT3: {
        apiVersion: 1,
        title: "Demo",
        entry: "index.js",
        permissions: [],
        contributes: [],
        actions: [],
      },
    }),
    "app/index.js": 'throw new Error("Do not load me")',
  };
}

async function fixture() {
  const root = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "git-catalog-test-"));
  const clock = { value: 0 };
  const heads = new Map<string, string>();
  const attempts: string[] = [];
  const reads: string[] = [];
  const removed: string[] = [];
  const readFailures = new Set<string>();
  const transport = {
    test: async (input: GitExtensionSourceInput) => ({
      branch: "main",
      commit: heads.get(input.url) ?? initial,
    }),
    fetch: async (input: GitExtensionSourceInput) => {
      attempts.push(input.url);
      const commit = heads.get(input.url) ?? initial;
      if (!commit) throw new GitTransportError({ message: "Git authentication failed." });
      return { branch: "main", commit };
    },
    tree: async (id: string, rev: string) => {
      reads.push(id);
      return Object.entries(files(rev)).map(([path, data]) => ({
        path,
        size: Buffer.byteLength(data),
        mode: "100644",
        oid: initial,
      }));
    },
    read: async (id: string, rev: string, file: GitFile) => {
      if (readFailures.has(id)) throw new Error("Private credential helper stderr");
      return Buffer.from(files(rev)[file.path]!);
    },
    remove: async (id: string) => {
      removed.push(id);
    },
    close: () => {},
  };
  const open = (notify: () => void = () => {}, signal?: AbortSignal) =>
    new GitExtensionCatalog(root, notify, {
      transport,
      now: () => clock.value,
      ...(signal ? { signal } : {}),
    });
  return {
    root,
    clock,
    heads,
    attempts,
    reads,
    removed,
    readFailures,
    transport,
    open,
    [Symbol.asyncDispose]: () => NodeFSP.rm(root, { recursive: true, force: true }),
  };
}

it("keeps the last good revision per source and never installs a release that changed after review", async () => {
  await using f = await fixture();
  const catalog = f.open();
  await expect(catalog.test(first)).resolves.toBe(initial);
  expect(await catalog.sources()).toEqual([]);
  await Promise.all([catalog.save(first), catalog.save(second)]);
  const [a, b] = await catalog.sources();
  const entries = await catalog.list();
  expect(entries.map((x) => x.source)).toEqual(["git:" + a!.id, "git:" + b!.id]);
  expect(entries.map((x) => x.name)).toEqual(["demo", "demo"]);
  const original = entries[0]!;
  const oldOther = entries[1]!;
  await expect(catalog.download({ ...original, digest: "0".repeat(64) })).rejects.toThrow(
    "changed",
  );
  await catalog.sync();
  expect(f.reads).toHaveLength(2);
  f.heads.set(first.url, "");
  f.heads.set(second.url, changed);
  await catalog.sync();
  expect(await catalog.sources()).toMatchObject([
    { error: "Git authentication failed.", commit: initial, count: 1 },
    { commit: changed, count: 1 },
  ]);
  await expect(catalog.download(oldOther)).rejects.toThrow("changed");
  expect(digestOf(await catalog.download(original))).toBe(original.digest);
  f.heads.set(first.url, changed);
  f.readFailures.add(a!.id);
  await catalog.sync(a!.id);
  const [failed] = await catalog.sources();
  expect(failed?.commit).toBe(initial);
  expect(failed?.error).not.toContain("Private credential");
  catalog.close();
  const restored = f.open();
  expect((await restored.list()).map((x) => x.version)).toEqual(["1.0.0", "1.0.1"]);
  const fetched = f.attempts.length;
  expect(digestOf(await restored.download(original))).toBe(original.digest);
  expect(f.attempts).toHaveLength(fetched);
  f.readFailures.clear();
  await restored.sync(a!.id);
  expect((await restored.sources())[0]?.error).toBeUndefined();
  await expect(restored.download(original)).rejects.toThrow("changed");
  const updated = (await restored.list())[0]!;
  const cache = NodePath.join(f.root, "git-catalog");
  const registry = JSON.parse(await NodeFSP.readFile(NodePath.join(cache, "sources.json"), "utf8"));
  await NodeFSP.writeFile(
    NodePath.join(cache, registry[0].directory, updated.digest + ".tgz"),
    "tampered",
  );
  await expect(restored.download(updated)).rejects.toThrow("cache changed");
  await restored.sync(a!.id);
  expect(digestOf(await restored.download(updated))).toBe(updated.digest);
  restored.close();
});

it("seeds a default source once and never restores one the user removed", async () => {
  await using f = await fixture();
  const catalog = f.open();
  await catalog.ensureDefaults([first]);
  const seeded = await catalog.sources();
  expect(seeded.map((s) => s.url)).toEqual([first.url]);
  // Re-seeding is idempotent.
  await catalog.ensureDefaults([first]);
  expect(await catalog.sources()).toHaveLength(1);
  // The user removes it; a later ensureDefaults must not bring it back.
  await catalog.remove(seeded[0]!.id);
  expect(await catalog.sources()).toHaveLength(0);
  await catalog.ensureDefaults([first]);
  expect(await catalog.sources()).toHaveLength(0);
  // A newly introduced default is still added; the removed one stays gone.
  await catalog.ensureDefaults([first, second]);
  expect((await catalog.sources()).map((s) => s.url)).toEqual([second.url]);
  catalog.close();
  // The marker persists across a reopen.
  const reopened = f.open();
  await reopened.ensureDefaults([first, second]);
  expect((await reopened.sources()).map((s) => s.url)).toEqual([second.url]);
  reopened.close();
});

it("respects hourly, manual and paused sources, and isolates changed identities", async () => {
  await using f = await fixture();
  const catalog = f.open();
  f.heads.set(first.url, "");
  await catalog.save(first);
  await catalog.save({ ...second, autoSync: false });
  const [a, b] = await catalog.sources();
  f.clock.value = 3599999;
  await catalog.syncDue();
  expect(f.attempts).toEqual([first.url, second.url]);
  f.clock.value++;
  await catalog.syncDue();
  await catalog.syncDue();
  expect(f.attempts).toEqual([first.url, second.url, first.url]);
  await catalog.save({ ...first, id: a!.id, paused: true });
  f.clock.value *= 2;
  await catalog.syncDue();
  expect(f.attempts).toHaveLength(3);
  await catalog.sync();
  expect(f.attempts.at(-1)).toBe(second.url);
  const old = (await catalog.list())[0]!;
  await catalog.save({ ...second, id: b!.id, label: "New label" });
  expect((await catalog.list())[0]?.git?.label).toBe("New label");
  await catalog.save({ ...second, id: b!.id, branch: "next" });
  expect((await catalog.list())[0]?.source).not.toEqual(old.source);
  await expect(catalog.download(old)).rejects.toThrow("changed");
  expect(f.removed).toContain(b!.id);
  const current = (await catalog.sources())[1]!;
  await catalog.remove(current.id);
  expect(await catalog.list()).toEqual([]);
  expect(f.removed).toContain(current.id);
  catalog.close();
});

it("shares an in-flight fetch and cannot restore a removed source after it completes", async () => {
  await using f = await fixture();
  const removed = Promise.withResolvers<void>();
  let removing = false;
  const catalog = f.open(() => {
    if (removing) removed.resolve();
  });
  await catalog.save(first);
  const [source] = await catalog.sources();
  const paused = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  const fetch = f.transport.fetch;
  f.transport.fetch = async (input) => {
    paused.resolve();
    await resume.promise;
    return fetch(input);
  };
  const refresh = catalog.sync(source!.id);
  await paused.promise;
  const joined = catalog.sync(source!.id);
  const stored = await catalog.list();
  expect((await catalog.sources())[0]?.syncing).toBe(true);
  removing = true;
  const pendingRemoval = catalog.remove(source!.id);
  await removed.promise;
  expect(await catalog.sources()).toEqual([]);
  resume.resolve();
  await Promise.all([refresh, joined, pendingRemoval]);
  expect(f.attempts).toHaveLength(2);
  await expect(catalog.download(stored[0]!)).rejects.toThrow("changed");
  catalog.close();
  const ctrl = new AbortController();
  const restored = f.open(() => {}, ctrl.signal);
  expect(await restored.sources()).toEqual([]);
  ctrl.abort();
  await expect(restored.syncDue()).rejects.toThrow("stopped");
});
