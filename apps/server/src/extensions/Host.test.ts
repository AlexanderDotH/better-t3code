// @effect-diagnostics nodeBuiltinImport:off -- Tests install real Node packages under disposable server roots.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeZlib from "node:zlib";
import { ExtensionsResult, ProjectId, ThreadId } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { expect, it } from "vite-plus/test";
import { packTar } from "modern-tar";
import { ExtensionHost } from "./Host.ts";

const a = ThreadId.make("chat-a"),
  b = ThreadId.make("chat-b");
async function packageArchive(files: Record<string, string>) {
  const entries = Object.entries(files).map(([name, body]) => ({
    header: { name: "package/" + name, type: "file" as const, size: Buffer.byteLength(body) },
    body,
  }));
  return NodeZlib.gzipSync(await packTar(entries)).toString("base64");
}

const name = "@fixture/approval";
function fixtureArchive(version: string) {
  return packageArchive({
    "package.json": JSON.stringify({
      name,
      version,
      betterT3: {
        apiVersion: 1,
        title: "Approval test",
        entry: "index.mjs",
        permissions: [],
        contributes: ["tools", "context", "storage"],
        actions: [
          { id: "count", title: "Get", kind: "read", agent: true },
          { id: "increment", title: "Set", kind: "write", agent: true },
          { id: "hold", title: "Store after release", kind: "read" },
          { id: "held", title: "Wait for hold", kind: "read" },
          { id: "release", title: "Release", kind: "read" },
        ],
      },
    }),
    "index.mjs": `const started=Promise.withResolvers(), gate=Promise.withResolvers();
   export default async function(request){
     const n=request.storage.chat.value??0;
     if(request.action==="hold"){started.resolve();await gate.promise;return {title:"Late",storage:{chat:{value:9}}};}
     if(request.action==="held"){await started.promise;return {};}
     if(request.action==="release"){gate.resolve();return {};}
     if(request.event==="prepare")return {confirmation:"Save?",fingerprint:String(n)};
     if(request.event==="context")return {context:"Saved value: "+n};
     if(request.action==="increment")return {storage:{chat:{value:n+1}},result:n+1};
     return {result:n};
   }`,
  });
}

async function fixture() {
  const root = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "bt-host-"));
  const scope = {
    cwd: root,
    branch: "feature/ABC-1",
    commit: "abc",
    issues: [],
    projectId: "project",
  };
  const projects = new Map<ThreadId, ProjectId>();
  const make = () =>
    new ExtensionHost(
      root,
      async (id) => ({ ...scope, projectId: projects.get(id) ?? scope.projectId }),
      async (id) => projects.get(id),
      () => 100,
    );
  const fixture = {
    root,
    scope,
    projects,
    host: make(),
    restart() {
      this.host.close();
      this.host = make();
    },
    async [Symbol.asyncDispose]() {
      this.host.close();
      await NodeFSP.rm(root, { recursive: true, force: true });
    },
  };
  return fixture;
}

it("keeps trust, storage and single-use approvals bound to the installed release and chat", async () => {
  await using f = await fixture();
  const input = { threadId: a, name };
  const count = { ...input, op: "action" as const, action: "count" };
  const increment = { ...count, action: "increment" };
  const propose = async () => {
    expect(await f.host.command(increment, true)).toEqual({ pending: true });
    const pending = (await f.host.snapshot(a)).statuses.find(
      (item) => item.name === name,
    )!.pending!;
    return { ...input, op: "approve" as const, token: pending.token };
  };
  const install = await f.host.command({ op: "install", archive: await fixtureArchive("1.0.0") });
  const digest = install.packages![0]!.digest;
  await expect(f.host.command(count)).rejects.toThrow("not active");
  await expect(f.host.command({ ...input, op: "activate", digest }, true)).rejects.toThrow(
    "person",
  );
  await f.host.command({ ...input, op: "activate", digest });
  expect(await f.host.tools(b)).toEqual([]);
  expect(await f.host.tools(a)).toMatchObject([{ name }]);
  const stale = await propose();
  f.scope.branch = "feature/ABC-2";
  await expect(f.host.command(stale)).rejects.toThrow("changed");
  const approved = await propose();
  await expect(f.host.command({ ...approved, threadId: b })).rejects.toThrow();
  await expect(f.host.command(approved, true)).rejects.toThrow("person");
  expect(await f.host.command(approved)).toEqual({ result: 1 });
  await expect(f.host.command(approved)).rejects.toThrow("no longer pending");
  await f.host.command({ ...input, threadId: b, op: "activate", digest });
  expect((await f.host.command({ ...count, threadId: b })).result).toBe(0);
  f.restart();
  expect((await f.host.command(count)).result).toBe(1);
  expect(await f.host.event(a, "context")).toContain("Saved value: 1");
  const old = await propose();
  const update = await f.host.command({ op: "install", archive: await fixtureArchive("1.1.0") });
  await expect(f.host.command({ ...input, op: "activate", digest })).rejects.toThrow("version");
  await f.host.command({ ...input, op: "activate", digest: update.packages![0]!.digest });
  await expect(f.host.command(old)).rejects.toThrow("no longer pending");
  expect((await f.host.command(count)).result).toBe(1);
  await f.host.command({ op: "uninstall", name, purge: true });
  expect((await f.host.snapshot()).packages).toEqual([]);
});

it("covers every root chat of a project until it is switched off or updated", async () => {
  await using f = await fixture();
  const projectId = ProjectId.make("project"),
    other = ProjectId.make("other"),
    later = ThreadId.make("chat-later"),
    stranger = ThreadId.make("chat-stranger"),
    subagent = ThreadId.make("chat-subagent");
  f.projects.set(a, projectId).set(b, other).set(stranger, other);
  const { packages } = await f.host.command({
    op: "install",
    archive: await fixtureArchive("1.0.0"),
  });
  const { digest } = packages![0]!;
  const status = async (id?: ThreadId) => (await f.host.snapshot(id)).statuses[0]!;
  const legacy = [{ name, digest, threads: [a, b], chat: {}, project: {}, global: {} }];
  await NodeFSP.writeFile(NodePath.join(f.root, "extensions.json"), JSON.stringify(legacy));
  f.restart();
  f.projects.set(later, projectId);
  expect(await status()).toMatchObject({ active: true, threads: [a, b], projects: [] });
  expect(await f.host.tools(a)).toHaveLength(1);
  expect(await f.host.tools(later)).toEqual([]);
  f.projects.delete(later);

  const on = { op: "activate" as const, name, digest, projectId };
  const off = { op: "deactivate" as const, name, projectId };
  await expect(f.host.command(on, true)).rejects.toThrow("person");
  await expect(f.host.command({ ...on, digest: "old" })).rejects.toThrow("version");
  await expect(f.host.command({ ...on, threadId: b })).rejects.toThrow("another project");
  expect(await f.host.command(on)).toEqual({});
  expect(await status()).toMatchObject({ active: true, threads: [b], projects: [projectId] });

  expect(await f.host.tools(later)).toEqual([]);
  f.projects.set(later, projectId);
  f.restart();
  expect(await f.host.tools(later)).toHaveLength(1);
  expect(await f.host.event(later, "context")).toContain("Saved value: 0");
  expect(await f.host.tools(stranger)).toEqual([]);
  expect(await f.host.command({ ...on, threadId: subagent })).toEqual({});
  expect(await f.host.tools(subagent)).toEqual([]);
  expect((await status(subagent)).active).toBe(false);
  await expect(f.host.command({ op: "deactivate", name, threadId: later })).rejects.toThrow(
    "whole project",
  );

  const chat = { name, threadId: later };
  expect(await f.host.command({ ...chat, op: "action", action: "increment" })).toEqual({
    pending: true,
  });
  const { token } = (await status(later)).pending!;
  const held = expect(
    f.host.command({ name, threadId: a, op: "action", action: "hold" }),
  ).rejects.toThrow("revoked");
  await f.host.command({ name, threadId: b, op: "action", action: "held" });
  await f.host.command(off);
  await f.host.command({ name, threadId: b, op: "action", action: "release" });
  await held;
  expect(await status()).toMatchObject({ active: true, threads: [b], projects: [] });
  expect(await f.host.tools(later)).toEqual([]);

  await f.host.command(on);
  expect(await status(later)).not.toHaveProperty("pending");
  await expect(f.host.command({ ...chat, op: "approve", token })).rejects.toThrow(
    "no longer pending",
  );
  expect(await status(a)).not.toHaveProperty("title");
  const count = { name, threadId: a, op: "action" as const, action: "count" };
  expect(await f.host.command(count)).toEqual({ result: 0 });

  f.projects.set(later, other);
  expect(await f.host.tools(later)).toEqual([]);
  await f.host.command({ op: "deactivate", name, threadId: b });
  expect(await status()).toMatchObject({ active: true, threads: [], projects: [projectId] });
  await f.host.command({ op: "install", archive: await fixtureArchive("1.1.0") });
  expect(await status()).toMatchObject({ active: false, threads: [], projects: [] });
  expect(await f.host.tools(a)).toEqual([]);
});

it("loads Strivion only after installation and refreshes branch, pin and gate state without a message", async () => {
  await using f = await fixture();
  expect((await f.host.snapshot()).packages).toEqual([]);
  expect((await f.host.command({ op: "search", includeNpm: false })).packages).toEqual([]);
  const files = await Promise.all(
    ["package.json", "index.mjs", "view.html"].map(async (filename) => [
      filename,
      await NodeFSP.readFile(
        new URL("../../../../extensions/strivion/" + filename, import.meta.url),
        "utf8",
      ),
    ]),
  );
  await f.host.command({ op: "install", archive: await packageArchive(Object.fromEntries(files)) });
  const [item] = (await f.host.snapshot()).packages;
  const name = item!.name;
  const base = { name, threadId: a };
  expect(await f.host.event(a, "context")).toBe("");
  const dir = NodePath.join(f.root, ".dev-governance");
  await NodeFSP.mkdir(NodePath.join(dir, "gates"), { recursive: true });
  await NodeFSP.writeFile(NodePath.join(dir, "binding.md"), "---\njira:\n  project: ABC\n---\n");
  const ledger = NodePath.join(dir, "gates", "ABC-1.yaml");
  await NodeFSP.writeFile(ledger, "story: ABC-1\nprofile: standard\ngates: {}\n");
  const encodeReply = Schema.encodeSync(Schema.toCodecJson(ExtensionsResult));
  const activation = await f.host.command({ ...base, op: "activate", digest: item!.digest });
  expect(encodeReply(activation)).toStrictEqual({});
  expect(encodeReply(await f.host.command({ ...base, op: "refresh" }))).toStrictEqual({});
  expect((await f.host.snapshot(a)).statuses[0]?.title).toBe("ABC-1");
  await NodeFSP.writeFile(
    ledger,
    "story: ABC-1\nprofile: standard\ngates:\n  G1:\n    passed_at: 2026-01-02\n",
  );
  await f.host.event(a, "refresh");
  expect((await f.host.snapshot(a)).statuses[0]?.steps?.[0]?.state).toBe("done");
  await f.host.command({ ...base, threadId: b, op: "activate", digest: item!.digest });
  await f.host.command({
    ...base,
    threadId: b,
    op: "action",
    action: "link",
    args: { key: "ABC-9" },
  });
  f.scope.branch = "feature/ABC-2";
  await f.host.event(a, "refresh");
  expect((await f.host.snapshot(a)).statuses[0]?.title).toBe("ABC-2");
  expect(await f.host.event(b, "context")).toContain("ABC-9");
});
