// @effect-diagnostics nodeBuiltinImport:off globalTimers:off -- Native child pipe callbacks own their process and request deadlines.
import * as NodeChildProcess from "node:child_process";
import * as NodePath from "node:path";
import * as NodeSea from "node:sea";
import * as NodeStream from "node:stream";
import * as NodeURL from "node:url";
import type { ExtensionRequest } from "@better-t3/extension-sdk";
import { ExtensionProgress, ExtensionResponse } from "@t3tools/contracts";
import { windowsSystem32Path } from "@t3tools/shared/windowsSystem";
import * as Schema from "effect/Schema";

const MAX_FRAME_BYTES = 2 * 1024 * 1024;
const MAX_IN_FLIGHT = 32;
const decodeReply = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Union([
      Schema.Struct({ id: Schema.Int, response: ExtensionResponse }),
      Schema.Struct({ id: Schema.Int, progress: Schema.String.check(Schema.isMaxLength(2048)) }),
      Schema.Struct({ id: Schema.Int, status: ExtensionProgress }),
      Schema.Struct({ id: Schema.Int, failed: Schema.Literal(true) }),
    ]),
  ),
  { onExcessProperty: "error" },
);

// oxlint-disable-next-line t3code/no-global-process-runtime -- Native callback boundary, outside the Effect runtime.
const windows = process.platform === "win32";

function launch(entry: string, extraEnv: Readonly<Record<string, string>> = {}) {
  const args = NodeSea.isSea()
    ? ["__extension-host", entry]
    : import.meta.url.endsWith(".ts")
      ? [
          "--experimental-strip-types",
          "--input-type=module",
          "--eval",
          "const { runExtensionHost } = await import(process.argv[1]); await runExtensionHost(process.argv[2])",
          new URL("./Runner.ts", import.meta.url).href,
          entry,
        ]
      : [
          process.argv[1] && NodePath.basename(process.argv[1]) === "bin.mjs"
            ? NodePath.resolve(process.argv[1])
            : NodeURL.fileURLToPath(new URL("./bin.mjs", import.meta.url)),
          "__extension-host",
          entry,
        ];
  // Avoid forwarding server credentials, preload hooks or provider tokens to a package.
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) =>
      /^(?:PATH|PATHEXT|HOME|USER|USERPROFILE|USERNAME|SHELL|COMSPEC|SYSTEMROOT|WINDIR|APPDATA|LOCALAPPDATA|PROGRAMFILES|TEMP|TMP|TMPDIR|LANG|LC_\w+|TZ|XDG_(?:CONFIG|DATA|CACHE)_HOME|SSH_AUTH_SOCK)$/i.test(
        name,
      ),
    ),
  );
  return NodeChildProcess.spawn(process.execPath, args, {
    cwd: NodePath.dirname(entry),
    // Explicit additions win over the allowlist; Host only passes extension-scoped values.
    env: { ...env, ...extraEnv, ELECTRON_RUN_AS_NODE: "1" },
    stdio: ["pipe", "ignore", "ignore", "pipe"],
    windowsHide: true,
    detached: !windows,
  });
}

function terminate(child: NodeChildProcess.ChildProcess) {
  if (!child.pid) return;
  if (!windows) {
    // The extension is its own process group. A timed-out CLI must not keep writing after it.
    try {
      process.kill(-child.pid, "SIGKILL");
    } catch {
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    }
  } else if (child.exitCode === null && child.signalCode === null) {
    NodeChildProcess.execFile(
      windowsSystem32Path(process.env, "taskkill.exe"),
      ["/pid", String(child.pid), "/T", "/F"],
      { windowsHide: true, timeout: 5000 },
      (error) => {
        if (error) child.kill("SIGKILL");
      },
    );
  }
}

interface Pending {
  readonly progress: (update: string | ExtensionProgress) => void;
  readonly resolve: (value: ExtensionResponse) => void;
  readonly reject: (error: Error) => void;
  readonly cleanup: () => void;
}

const envKey = (env: Readonly<Record<string, string>>) =>
  JSON.stringify(Object.entries(env).sort(([a], [b]) => a.localeCompare(b)));

class Host {
  readonly entry: string;
  readonly envKey: string;
  private readonly child: ReturnType<typeof launch>;
  private readonly input: NodeStream.Writable;
  private readonly onStop: () => void;
  private readonly pending = new Map<number, Pending>();
  private nextId = 0;
  private stopped = false;
  private buffer = "";

  constructor(entry: string, onStop: () => void, env: Readonly<Record<string, string>> = {}) {
    this.entry = entry;
    this.envKey = envKey(env);
    this.onStop = onStop;
    const child = launch(entry, env);
    this.child = child;
    child.once("error", () => this.stop("Extension could not start."));
    child.once("exit", () => this.stop("Extension process exited."));
    child.stdin?.on("error", () => this.stop("Extension input closed."));
    const output = child.stdio[3];
    if (!child.stdin || !(output instanceof NodeStream.Readable)) {
      this.stop("Extension pipes unavailable.");
      throw new Error("Extension pipes unavailable.");
    }
    this.input = child.stdin;
    output.setEncoding("utf8");
    output.on("data", (chunk: string) => this.receive(chunk));
    output.once("error", () => this.stop("Extension output closed."));
    output.once("end", () => this.stop("Extension process exited."));
  }

  private receive(chunk: string) {
    if (this.stopped) return;
    try {
      let start = 0;
      while (start < chunk.length && !this.stopped) {
        const end = chunk.indexOf("\n", start);
        this.buffer += chunk.slice(start, end === -1 ? undefined : end);
        if (this.buffer.length > MAX_FRAME_BYTES) return this.stop("Extension reply too large.");
        if (end === -1) return;
        if (Buffer.byteLength(this.buffer) > MAX_FRAME_BYTES)
          return this.stop("Extension reply too large.");
        const message = decodeReply(this.buffer);
        this.buffer = "";
        start = end + 1;
        const pending = this.pending.get(message.id);
        if (!pending) return this.stop("Unexpected extension reply.");
        if ("progress" in message) {
          pending.progress(message.progress);
          continue;
        }
        if ("status" in message) {
          pending.progress(message.status);
          continue;
        }
        this.pending.delete(message.id);
        pending.cleanup();
        if ("failed" in message) pending.reject(new Error("Extension request failed."));
        else pending.resolve(message.response);
      }
    } catch {
      this.stop("Invalid extension reply.");
    }
  }

  async call(
    request: ExtensionRequest,
    progress: (update: string | ExtensionProgress) => void,
    timeoutMs: number,
    signal?: AbortSignal,
  ) {
    if (this.pending.size >= MAX_IN_FLIGHT) throw new Error("Extension is busy.");
    const id = ++this.nextId;
    const frame = JSON.stringify({ id, request }) + "\n";
    if (Buffer.byteLength(frame) > MAX_FRAME_BYTES) throw new Error("Extension request too large.");
    return new Promise<ExtensionResponse>((resolve, reject) => {
      const cancel = () => this.stop("Extension request cancelled.");
      const timer = setTimeout(() => this.stop("Extension request timed out."), timeoutMs);
      timer.unref();
      const cleanup = () => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", cancel);
      };
      this.pending.set(id, { resolve, reject, cleanup, progress });
      signal?.addEventListener("abort", cancel, { once: true });
      this.input.write(frame);
    });
  }

  stop(reason = "Extension stopped.") {
    if (this.stopped) return;
    this.stopped = true;
    this.onStop();
    for (const pending of this.pending.values()) {
      pending.cleanup();
      pending.reject(new Error(reason));
    }
    this.pending.clear();
    terminate(this.child);
    this.child.stdin?.destroy();
    this.child.stdio[3]?.destroy();
  }
}

/** Callers verify the package at launch and the approval digest and thread on each call. */
export class ExtensionRuntime {
  private readonly hosts = new Map<string, Host>();
  private closed = false;

  isRunning(name: string) {
    return this.hosts.has(name);
  }

  async call(
    name: string,
    entry: string,
    request: ExtensionRequest,
    progress: (update: string | ExtensionProgress) => void,
    timeoutMs: number,
    signal?: AbortSignal,
    env: Readonly<Record<string, string>> = {},
  ): Promise<ExtensionResponse> {
    signal?.throwIfAborted();
    if (this.closed) throw new Error("Extension runtime closed.");
    if (!NodePath.isAbsolute(entry)) throw new Error("Invalid extension entry.");
    let host = this.hosts.get(name);
    if (host?.entry !== entry || host.envKey !== envKey(env)) {
      host?.stop();
      host = new Host(entry, () => this.hosts.delete(name), env);
      this.hosts.set(name, host);
    }
    return host.call(request, progress, timeoutMs, signal);
  }

  stop(name: string) {
    this.hosts.get(name)?.stop();
  }

  close() {
    this.closed = true;
    for (const host of this.hosts.values()) host.stop();
  }
}
