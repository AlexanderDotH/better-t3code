// @effect-diagnostics nodeBuiltinImport:off -- Real extension processes load isolated fixture packages.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import type { ExtensionHandler, ExtensionRequest } from "@better-t3/extension-sdk";
import { expect, it, vi } from "vite-plus/test";
import { ExtensionRuntime } from "./Runtime.ts";

const source = `
let release;
export default async ({ threadId, action }, progress) => {
  process.stdout.write("noise on stdout");
  if (action === "crash") process.exit(7);
  if (action === "malformed") return { steps: [{ label: "Bad", state: "unknown" }] };
  if (action === "oversized") return { result: "x".repeat(3 * 1024 * 1024) };
  if (action === "throw") throw new Error("sensitive exception");
  if (action === "env") return { result: { token: process.env.T3_MODEL_TOKEN ?? null, url: process.env.T3_MODEL_URL ?? null, secret: process.env.T3_TEST_SECRET ?? null, pid: process.pid } };
  if (action === "hold") {
    const waiter = new Promise((resolve) => { release = resolve; });
    progress("waiting");
    progress({ detail: "Waiting for two" });
    await waiter;
  }
  if (action === "release") release();
  progress(threadId);
  return { title: threadId, result: process.pid };
};
`;

async function fixture() {
  const cwd = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "extension test #"));
  const entry = NodePath.join(cwd, "main.mjs");
  await NodeFSP.writeFile(entry, source);
  const runtime = new ExtensionRuntime();
  const request: ExtensionRequest = {
    event: "action",
    threadId: "chat",
    projectId: "project",
    cwd,
    dataDir: cwd,
    branch: "main",
    commit: "a1",
    issues: [],
    storage: { chat: {}, project: {}, global: {} },
  };
  return {
    runtime,
    call: (
      action: string,
      threadId = "chat",
      progress: Parameters<ExtensionHandler>[1] = () => {},
      name = "fixture",
      env: Record<string, string> = {},
    ) =>
      runtime.call(name, entry, { ...request, threadId, action }, progress, 10_000, undefined, env),
    async [Symbol.asyncDispose]() {
      runtime.close();
      await NodeFSP.rm(cwd, { force: true, recursive: true });
    },
  };
}

it("routes concurrent replies and progress to the initiating chat, independently of stdout", async () => {
  await using host = await fixture();
  const started = Promise.withResolvers<void>();
  const updates: unknown[] = [];
  const first = host.call("hold", "one", (update) => {
    updates.push(update);
    started.resolve();
  });
  await Promise.race([started.promise, first]);
  expect(host.runtime.isRunning("fixture")).toBe(true);
  const second = await host.call("release", "two");
  expect(second.title).toBe("two");
  expect(second.result).not.toBe(process.pid);
  expect(await first).toEqual({ title: "one", result: second.result });
  expect(updates).toEqual(["waiting", { detail: "Waiting for two" }, "one"]);
});

it("bounds malformed replies and restarts a crashed host without affecting a second package", async () => {
  await using host = await fixture();
  const other = () => host.call("read", "second", undefined, "other");
  const initial = await other();
  await expect(host.call("throw")).rejects.toThrow("Extension request failed.");
  await expect(host.call("malformed")).rejects.toThrow("Invalid extension reply.");
  await expect(host.call("oversized")).rejects.toThrow("Extension reply too large.");
  await expect(host.call("crash")).rejects.toThrow("Extension process exited.");
  expect(host.runtime.isRunning("fixture")).toBe(false);
  expect(host.runtime.isRunning("other")).toBe(true);
  expect((await host.call("read")).title).toBe("chat");
  expect(await other()).toEqual(initial);
});

it("passes only explicit extra environment variables and relaunches when they change", async () => {
  await using host = await fixture();
  process.env.T3_MODEL_TOKEN = "server-token";
  process.env.T3_TEST_SECRET = "server-secret";
  try {
    const first = await host.call("env", "chat", undefined, "fixture", {
      T3_MODEL_TOKEN: "one",
      T3_MODEL_URL: "http://127.0.0.1:3773/internal/model/complete",
    });
    expect(first.result).toMatchObject({
      token: "one",
      url: "http://127.0.0.1:3773/internal/model/complete",
      secret: null,
    });
    const same = await host.call("env", "chat", undefined, "fixture", {
      T3_MODEL_TOKEN: "one",
      T3_MODEL_URL: "http://127.0.0.1:3773/internal/model/complete",
    });
    expect((same.result as { pid: number }).pid).toBe((first.result as { pid: number }).pid);
    const changed = await host.call("env", "chat", undefined, "fixture", {
      T3_MODEL_TOKEN: "two",
    });
    expect(changed.result).toMatchObject({ token: "two", url: null, secret: null });
    expect((changed.result as { pid: number }).pid).not.toBe((first.result as { pid: number }).pid);
  } finally {
    delete process.env.T3_MODEL_TOKEN;
    delete process.env.T3_TEST_SECRET;
  }
});

it("rejects in-flight work on deadline and revocation without accepting late replies", async () => {
  await using host = await fixture();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    const started = Promise.withResolvers<void>();
    const failure = expect(host.call("hold", "first", () => started.resolve())).rejects.toThrow(
      "timed out",
    );
    await Promise.race([started.promise, failure]);
    await vi.advanceTimersByTimeAsync(10_000);
    await failure;
  } finally {
    vi.useRealTimers();
  }
  const inflight = host.call("hold", "second", () => host.runtime.stop("fixture"));
  await expect(inflight).rejects.toThrow("Extension stopped.");
  expect(host.runtime.isRunning("fixture")).toBe(false);
  host.runtime.close();
  await expect(host.call("read")).rejects.toThrow("runtime closed");
});
