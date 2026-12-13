// @effect-diagnostics nodeBuiltinImport:off -- Tests install real Node packages under disposable server roots.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeZlib from "node:zlib";
import { ExtensionsResult, ThreadId } from "@t3tools/contracts";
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
        ],
      },
    }),
    "index.mjs": `export default function(request){
     const n=request.storage.chat.value??0;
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
  const make = () =>
    new ExtensionHost(
      root,
      async () => scope,
      () => 100,
    );
  const fixture = {
    root,
    scope,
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
