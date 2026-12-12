// @effect-diagnostics nodeBuiltinImport:off -- Exercise real Git against an isolated, local upload-pack server.
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { expect, it } from "vite-plus/test";
import { GitTransport, GitTransportError, validateGitSource } from "./GitTransport.ts";

const source = {
  label: "Team",
  url: "git@catalog.invalid:team/registry.git",
  id: "catalog-a",
  autoSync: true,
  paused: false,
};
it("only accepts Git HTTPS and SSH sources, clean refs and relative directories", () => {
  for (const url of [
    source.url,
    "https://host.example:8080/a/b",
    "ssh://git@host.example:5022/a/b",
    "git@[::1]:team/apps.git",
  ])
    validateGitSource({ ...source, url, branch: "release/1.2", directory: "extensions/team" });
  for (const url of [
    "https://user:token@host/team",
    "https://host/team?token=redacted",
    "ssh://git:secret@host/team",
    "file:///tmp/store",
    "ext::unsafe",
    "git@-host:repo",
    "ssh://-oProxyCommand=foo/test",
    "https://host/team\nother",
    "/tmp/local",
    "--upload-pack=bad",
  ])
    expect(() => validateGitSource({ ...source, url })).toThrow(GitTransportError);
  for (const branch of [
    "--other",
    "dev:refs/heads/test",
    "HEAD",
    "cat..evil",
    "main\nother",
    "bad.lock",
    "a/*",
  ])
    expect(() => validateGitSource({ ...source, branch })).toThrow(GitTransportError);
  for (const directory of ["../archive", "/absolute", ".git/local", "some\\path", "test/../../bad"])
    expect(() => validateGitSource({ ...source, directory })).toThrow(GitTransportError);
});

const exec = NodeUtil.promisify(NodeChildProcess.execFile);
it.skipIf(HostProcess.Platform.defaultValue() === "win32")(
  "uses SSH noninteractively, pins exact revisions, never checks out files and rejects unsafe batch reads",
  async () => {
    const root = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "git-transport-"));
    const repo = NodePath.join(root, "fixture");
    const env = {
      PATH: root + NodePath.delimiter + process.env.PATH,
      HOME: root,
      GIT_CONFIG_NOSYSTEM: "1",
      SSH_AUTH_SOCK: NodePath.join(root, "agent"),
    };
    const transport = new GitTransport(root, { ...env, GIT_DIR: repo, GIT_WORK_TREE: repo });
    const git = async (...args: string[]) =>
      (await exec("git", args, { cwd: repo, env })).stdout.trim();
    try {
      await NodeFSP.mkdir(repo);
      await git("init", "--quiet", "--initial-branch=trunk");
      await git("config", "user.name", "Example");
      await git("config", "user.email", "user@example.invalid");
      await NodeFSP.writeFile(NodePath.join(repo, "entry.js"), "content");
      await NodeFSP.writeFile(NodePath.join(repo, "data binary"), Buffer.from([0, 10, 255]));
      await NodeFSP.symlink("../other", NodePath.join(repo, "link"));
      await git("add", ".");
      await git("commit", "-qm", "fixture");
      const original = await git("rev-parse", "HEAD");
      await NodeFSP.writeFile(
        NodePath.join(root, "ssh"),
        `#!/bin/sh
set -eu
[ "$GIT_TERMINAL_PROMPT" = 0 ]
[ "$SSH_AUTH_SOCK" = "$HOME/agent" ]
case "$*" in
  *BatchMode=yes*StrictHostKeyChecking=yes*) ;;
  *) exit 10 ;;
esac
case "$*" in
  *deny.invalid*) echo "TEST_ONLY permission denied" >&2; exit 1 ;;
  *unknown.invalid*) echo "TEST_ONLY host key verification failed" >&2; exit 1 ;;
esac
exec git-upload-pack "$HOME/fixture"
`,
        { mode: 0o700 },
      );
      await git("config", "--global", "hook.guard.event", "reference-transaction");
      await git("config", "--global", "hook.guard.command", 'echo called > "$HOME/hook-output"');
      const first = await transport.fetch(source);
      await expect(NodeFSP.stat(NodePath.join(root, "hook-output"))).rejects.toMatchObject({
        code: "ENOENT",
      });
      await git("config", "--global", "--remove-section", "hook.guard");
      expect(first).toEqual({ branch: "trunk", commit: original });
      expect(await transport.test({ ...source, branch: "trunk" })).toEqual(first);
      await expect(transport.test({ ...source, branch: "absent" })).rejects.toThrow(
        "branch unavailable",
      );
      await git("commit", "--allow-empty", "-qm", "next");
      const tree = await transport.tree(source.id, first.commit);
      expect(tree.map((f) => f.path)).toEqual(["data binary", "entry.js", "link"]);
      const [binary, entry, link] = tree;
      const [one, two] = await transport.readMany(source.id, original, [entry!, binary!], 10);
      expect(Buffer.from(one!).toString()).toBe("content");
      expect(Buffer.from(two!)).toEqual(Buffer.from([0, 10, 255]));
      await expect(transport.read(source.id, original, link!, 10)).rejects.toThrow("regular");
      await expect(transport.read(source.id, original, entry!, 6)).rejects.toThrow("size limit");
      await expect(
        transport.read(source.id, original, { ...entry!, oid: binary!.oid }, 7),
      ).rejects.toThrow("revision");
      await expect(transport.tree(source.id, "--help")).rejects.toThrow(GitTransportError);
      const next = await transport.fetch(source, original);
      expect(next.commit).toBe(await git("rev-parse", "HEAD"));
      expect(await transport.fetch(source, next.commit)).toEqual(next);
      const cache = await NodeFSP.readdir(NodePath.join(root, "git-objects"), { recursive: true });
      expect(cache.some((p) => p.endsWith("entry.js"))).toBe(false);
      expect(cache.some((p) => p.includes(original))).toBe(false);
      for (const [hostname, reason] of [
        ["deny", "authentication failed"],
        ["unknown", "host key"],
      ] as const) {
        const failure = await transport
          .test({ ...source, url: `git@${hostname}.invalid:team/repo` })
          .catch((cause: unknown) => cause);
        expect(failure).toBeInstanceOf(GitTransportError);
        expect(String(failure)).toContain(reason);
        expect(String(failure)).not.toContain("TEST_ONLY");
      }
      await transport.remove(source.id);
      expect(await NodeFSP.readdir(NodePath.join(root, "git-objects"))).toEqual([]);
    } finally {
      transport.close();
      await NodeFSP.rm(root, { recursive: true, force: true });
    }
  },
);
