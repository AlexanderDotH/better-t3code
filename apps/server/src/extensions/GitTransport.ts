// @effect-diagnostics nodeBuiltinImport:off -- Binary Git plumbing at the Node package-store boundary.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import type { GitExtensionSourceInput } from "@t3tools/contracts";
import * as Schema from "effect/Schema";

const oidPattern = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const maxTreeEntries = 25000;
const maxTreeBytes = 8 * 1024 * 1024;
const maxReadBytes = 32 * 1024 * 1024;
const validHost = /^(?:[a-zA-Z0-9_][a-zA-Z0-9_.-]*|\[[a-fA-F0-9:]+\])$/;
const validUser = /^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/;

export interface GitFile {
  readonly path: string;
  readonly mode: string;
  readonly oid: string;
  readonly size: number;
}

export class GitTransportError extends Schema.TaggedError<GitTransportError>()(
  "GitTransportError",
  { message: Schema.String },
) {}

function validUrl(url: string) {
  if (url.length > 2048 || /[\s\p{Cc}\\?#]/u.test(url)) return false;
  if (!url.startsWith("ssh://") && !url.startsWith("https://")) {
    const scp = /^([^@]+)@(\[[^\]]+\]|[^:]+):(.+)$/.exec(url);
    return (
      scp !== null && validUser.test(scp[1]!) && validHost.test(scp[2]!) && !scp[3]!.startsWith("-")
    );
  }
  const parsed = URL.parse(url);
  if (!parsed || !validHost.test(parsed.hostname) || parsed.pathname.length < 2) return false;
  const authority = url.split("/")[2] ?? "";
  if (parsed.protocol === "https:") return !!authority && !authority.includes("@");
  return (
    parsed.protocol === "ssh:" &&
    !authority.includes(":@") &&
    !parsed.password &&
    (!authority.includes("@") || validUser.test(parsed.username))
  );
}

function validateBranch(branch: string) {
  if (
    !branch ||
    branch.startsWith("-") ||
    branch === "HEAD" ||
    branch.endsWith(".") ||
    branch.includes("..") ||
    branch.includes("@{") ||
    /[\s\p{Cc}~^:?*[\\]/u.test(branch) ||
    branch.split("/").some((part) => !part || part.startsWith(".") || part.endsWith(".lock"))
  ) {
    throw new GitTransportError({ message: "Invalid Git branch name." });
  }
}

export function validateGitSource(source: GitExtensionSourceInput) {
  if (!source.label.trim())
    throw new GitTransportError({ message: "Enter a name for this Git source." });
  if (!validUrl(source.url))
    throw new GitTransportError({
      message: "Use an HTTPS or SSH Git URL without a password or token.",
    });
  if (source.branch !== undefined) validateBranch(source.branch);
  if (
    source.directory !== undefined &&
    (/[\\:\p{Cc}]/u.test(source.directory) ||
      source.directory
        .split("/")
        .some((part) => !part || part === "." || part === ".." || part.toLowerCase() === ".git"))
  )
    throw new GitTransportError({ message: "Use a relative directory inside the repository." });
}

// Git and its credential helpers may echo URLs and credentials. Only pass fixed diagnostics on.
function failure(error: NodeChildProcess.ExecFileException, stderr: Buffer) {
  const detail = stderr.toString("utf8");
  if (error.code === "ENOENT")
    return new GitTransportError({ message: "Git or its cache is unavailable on the server." });
  if (error.killed || error.name === "AbortError")
    return new GitTransportError({ message: "Git operation cancelled or timed out." });
  if (error.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER")
    return new GitTransportError({ message: "Git catalog exceeds the size limit." });
  if (
    /host key verification failed|host identification has changed|no .*host key is known/i.test(
      detail,
    )
  )
    return new GitTransportError({
      message: "Verify the Git server's SSH host key on this environment.",
    });
  if (
    /permission denied|authentication failed|could not read (?:username|password)|access denied|terminal prompts disabled|error: (?:401|403)/i.test(
      detail,
    )
  )
    return new GitTransportError({
      message:
        "Git authentication failed. Check this environment's SSH agent or HTTPS credential helper.",
    });
  if (/repository .*not found|does not appear to be a git repository/i.test(detail))
    return new GitTransportError({
      message: "Repository unavailable. Check the URL and read access on this environment.",
    });
  return new GitTransportError({
    message: "Could not read the Git catalog. Check the repository URL, branch and connection.",
  });
}

function gitEnvironment(inherited: NodeJS.ProcessEnv, root: string): NodeJS.ProcessEnv {
  const env = Object.fromEntries(
    Object.entries(inherited).filter(([key]) =>
      /^(?:PATH|PATHEXT|HOME|USER|USERPROFILE|USERNAME|SHELL|COMSPEC|SYSTEMROOT|WINDIR|APPDATA|LOCALAPPDATA|PROGRAMFILES|TEMP|TMP|TMPDIR|XDG_(?:CONFIG|DATA|CACHE|RUNTIME)_HOME|XDG_RUNTIME_DIR|DBUS_SESSION_BUS_ADDRESS|SSH_AUTH_SOCK|GIT_CONFIG_GLOBAL|GIT_CONFIG_NOSYSTEM|GIT_SSL_CAINFO|SSL_CERT_FILE|HTTPS?_PROXY|NO_PROXY)$/i.test(
        key,
      ),
    ),
  );
  return {
    ...env,
    LC_ALL: "C",
    LANGUAGE: "C",
    GIT_CEILING_DIRECTORIES: NodePath.dirname(root),
    GIT_ALLOW_PROTOCOL: "https:ssh",
    GIT_TERMINAL_PROMPT: "0",
    GIT_ASKPASS: "",
    GCM_INTERACTIVE: "never",
    SSH_ASKPASS: "",
    SSH_ASKPASS_REQUIRE: "never",
    GIT_SSH_VARIANT: "ssh",
    GIT_SSH_COMMAND: "ssh -o BatchMode=yes -o StrictHostKeyChecking=yes -o ConnectTimeout=15",
    GIT_NO_REPLACE_OBJECTS: "1",
    GIT_LFS_SKIP_SMUDGE: "1",
  };
}

export class GitTransport {
  private readonly root: string;
  private readonly env: NodeJS.ProcessEnv;
  private readonly abort = new AbortController();

  constructor(root: string, env: NodeJS.ProcessEnv = process.env) {
    this.root = NodePath.resolve(root, "git-objects");
    this.env = gitEnvironment(env, this.root);
  }

  close() {
    this.abort.abort();
  }

  private path(id: string, commit?: string) {
    if (commit !== undefined && !oidPattern.test(commit))
      throw new GitTransportError({ message: "Invalid Git revision." });
    return NodePath.join(
      this.root,
      NodeCrypto.createHash("sha256").update(id).digest("hex"),
      commit ?? "",
    );
  }

  private git(cwd: string, args: string[], maxBuffer = 64 * 1024, input?: string) {
    return new Promise<Buffer>((resolve, reject) => {
      const child = NodeChildProcess.execFile(
        "git",
        [
          "-c",
          "core.hooksPath=/dev/null",
          "-c",
          "hook.reference-transaction.enabled=false",
          "-c",
          "hook.pre-auto-gc.enabled=false",
          "-c",
          "submodule.recurse=false",
          "-c",
          "http.followRedirects=false",
          "-c",
          "fetch.fsckObjects=true",
          "-c",
          "gc.auto=0",
          ...args,
        ],
        {
          cwd,
          env: this.env,
          signal: this.abort.signal,
          timeout: args[0] === "fetch" ? 120000 : 30000,
          windowsHide: true,
          encoding: "buffer",
          maxBuffer,
        },
        (error, stdout, stderr) => (error ? reject(failure(error, stderr)) : resolve(stdout)),
      );
      // Git can exit before a batch is written. Its exit status carries the error.
      child.stdin?.on("error", () => {}).end(input);
    });
  }

  async test(source: GitExtensionSourceInput) {
    validateGitSource(source);
    await NodeFSP.mkdir(this.root, { recursive: true, mode: 0o700 });
    const ref = source.branch ? `refs/heads/${source.branch}` : "HEAD";
    const listing = (await this.git(this.root, ["ls-remote", "--symref", "--", source.url, ref]))
      .toString("utf8")
      .split("\n");
    const branch =
      source.branch ??
      listing
        .find((line) => line.startsWith("ref: refs/heads/") && line.endsWith("\tHEAD"))
        ?.slice("ref: refs/heads/".length, -5);
    const commit = listing
      .find((line) => line.endsWith("\t" + ref) && !line.startsWith("ref: "))
      ?.split("\t")[0];
    if (!branch || !commit || !oidPattern.test(commit))
      throw new GitTransportError({
        message: "Git branch unavailable. Check the branch name or set a default branch.",
      });
    validateBranch(branch);
    return { branch, commit };
  }

  async fetch(source: GitExtensionSourceInput & { id: string }, previousCommit?: string) {
    const revision = await this.test(source);
    const { commit } = revision;
    const directory = this.path(source.id);
    const destination = this.path(source.id, commit);
    if (
      previousCommit === commit &&
      (await NodeFSP.stat(NodePath.join(destination, "HEAD")).then(
        (stat) => stat.isFile(),
        () => false,
      ))
    )
      return revision;
    await NodeFSP.mkdir(directory, { recursive: true, mode: 0o700 });
    const stage = await NodeFSP.mkdtemp(NodePath.join(directory, ".fetch-"));
    try {
      await this.git(stage, [
        "init",
        "--bare",
        "--quiet",
        "--template=",
        "--object-format=" + (commit.length === 64 ? "sha256" : "sha1"),
        ".",
      ]);
      await this.git(stage, [
        "fetch",
        "--quiet",
        "--depth=1",
        "--no-tags",
        "--no-recurse-submodules",
        "--no-write-fetch-head",
        "--",
        source.url,
        commit + ":refs/t3/catalog",
      ]);
      if (
        (await this.git(stage, ["rev-parse", "--verify", "refs/t3/catalog^{commit}"]))
          .toString("utf8")
          .trim() !== commit
      )
        throw new GitTransportError({ message: "The Git revision changed. Refresh the catalog." });
      await NodeFSP.rm(destination, { recursive: true, force: true });
      await NodeFSP.rename(stage, destination);
    } finally {
      await NodeFSP.rm(stage, { recursive: true, force: true });
    }
    // Packages are cached separately. Keep only the current shallow object database per source.
    for (const entry of await NodeFSP.readdir(directory)) {
      if (entry !== commit && oidPattern.test(entry))
        await NodeFSP.rm(NodePath.join(directory, entry), { recursive: true, force: true });
    }
    return revision;
  }

  async tree(id: string, commit: string): Promise<GitFile[]> {
    const data = await this.git(
      this.path(id, commit),
      ["ls-tree", "-rlz", "--full-tree", commit],
      maxTreeBytes,
    );
    const files: GitFile[] = [];
    for (const line of data.toString("utf8").split("\0")) {
      if (!line) continue;
      const match = /^(\d{6}) (?:blob|commit) ([0-9a-f]+) +(-|\d+)\t([\s\S]+)$/.exec(line);
      if (!match || !oidPattern.test(match[2]!))
        throw new GitTransportError({ message: "Invalid Git tree." });
      if (files.length >= maxTreeEntries)
        throw new GitTransportError({ message: "Too many files in the Git catalog." });
      files.push({
        mode: match[1]!,
        oid: match[2]!,
        size: match[3] === "-" ? -1 : Number(match[3]),
        path: match[4]!,
      });
    }
    return files;
  }

  async read(id: string, commit: string, file: GitFile, maxBytes: number) {
    return (await this.readMany(id, commit, [file], maxBytes))[0]!;
  }

  async readMany(
    id: string,
    commit: string,
    files: readonly GitFile[],
    maxBytes: number,
  ): Promise<Uint8Array[]> {
    const directory = this.path(id, commit);
    if (files.length === 0) return [];
    if (files.length > 4096 || !Number.isSafeInteger(maxBytes))
      throw new GitTransportError({ message: "Invalid Git batch size." });
    let size = 0;
    const lines = files.map((file) => {
      if (
        !["100644", "100755"].includes(file.mode) ||
        !oidPattern.test(file.oid) ||
        !Number.isSafeInteger(file.size) ||
        file.size < 0 ||
        /[\p{Cc}]/u.test(file.path) ||
        file.path.split("/").some((part) => !part || part === "." || part === "..")
      )
        throw new GitTransportError({ message: "Expected a regular Git file." });
      size += file.size;
      if (size > Math.min(maxBytes, maxReadBytes))
        throw new GitTransportError({ message: "Git file exceeds the size limit." });
      return commit + ":" + file.path + "\n";
    });
    const output = await this.git(
      directory,
      ["cat-file", "--batch"],
      Math.max(65536, size + files.length * 96),
      lines.join(""),
    );
    let position = 0;
    return files.map((file) => {
      const header = file.oid + " blob " + file.size + "\n";
      const end = position + header.length;
      if (output.toString("utf8", position, end) !== header || output[end + file.size] !== 10)
        throw new GitTransportError({ message: "Git file does not match the catalog revision." });
      position = end + file.size + 1;
      return output.subarray(end, position - 1);
    });
  }

  async remove(id: string) {
    await NodeFSP.rm(this.path(id), { recursive: true, force: true });
  }
}
