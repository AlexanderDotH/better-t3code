import {
  AGENT_APP_RPC_UPLOAD_MAX_BYTES,
  AGENT_APP_TOTAL_FILE_MAX_BYTES,
  AgentAppId,
  EnvironmentId,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  agentAppApprovalChanges,
  agentAppErrorFix,
  agentAppErrorText,
  agentAppUploadRefusal,
  agentAppUploadStatusError,
  createAgentAppArchive,
  createAgentAppTools,
  findSameAgentApp,
} from "./agentApps.logic";

const id = AgentAppId.make("app-1");

describe("agent app tools", () => {
  const environmentId = EnvironmentId.make("env");
  const commands = {
    request: "request",
    listFiles: "listFiles",
    readFileText: "readFileText",
    startAgent: "startAgent",
    agentStatus: "agentStatus",
    listRecords: "listRecords",
    saveRecord: "saveRecord",
    deleteRecord: "deleteRecord",
  } as unknown as Parameters<typeof createAgentAppTools>[0]["commands"];
  const setup = (answers: Record<string, unknown>, supportsRecords = true) => {
    const calls: Array<{ command: unknown; input: unknown }> = [];
    const tools = createAgentAppTools({
      appId: id,
      environmentId,
      commands,
      supportsRecords: () => supportsRecords,
      call: async (command, input) => {
        calls.push({ command, input });
        return answers[command as unknown as string] as never;
      },
      fail: (error) => {
        throw error;
      },
    });
    return { tools, calls };
  };

  it("answers agent_status without a thread as idle, without asking the server", async () => {
    const { tools, calls } = setup({});
    expect(await tools.agent_status({ threadId: "  " })).toEqual({
      status: "idle",
      title: "",
      text: "",
      updatedAt: null,
    });
    expect(await tools.agent_status({})).toMatchObject({ status: "idle" });
    expect(calls).toEqual([]);
  });

  it("starts agents and reads their status with the last answer as text", async () => {
    const { tools, calls } = setup({
      startAgent: { threadId: "thread-9" },
      agentStatus: { status: "completed", title: "Fix", updatedAt: "2026-01-01T00:00:00.000Z" },
    });
    expect(await tools.agent_start({ prompt: " Fix it ", title: "Fix" })).toEqual({
      threadId: "thread-9",
    });
    expect(calls[0]?.input).toEqual({
      environmentId,
      input: { id, prompt: "Fix it", title: "Fix" },
    });
    expect(await tools.agent_status({ threadId: "thread-9" })).toEqual({
      status: "completed",
      title: "Fix",
      text: "",
      updatedAt: "2026-01-01T00:00:00.000Z",
    });
    await expect(tools.agent_start({ prompt: "" })).rejects.toThrow("without a prompt");
  });

  it("stores records only on an environment that can", async () => {
    const saved = { id: "n1", data: { title: "A" }, createdAt: "c", updatedAt: "u" };
    const { tools, calls } = setup({ saveRecord: saved });
    expect(await tools.record_save({ collection: "notes", data: { title: "A" } })).toMatchObject({
      id: "n1",
      title: "A",
    });
    expect(calls[0]).toEqual({
      command: "saveRecord",
      input: { environmentId, input: { id, collection: "notes", data: { title: "A" } } },
    });
    const old = setup({}, false);
    await expect(old.tools.records({ collection: "notes" })).rejects.toThrow("Update T3 Code");
    expect(old.calls).toEqual([]);
  });

  it("maps saveAs, bodyFile, timeouts and paged reads through", async () => {
    const { tools, calls } = setup({
      request: { status: 200, headers: {}, truncated: false, savedFile: { name: "a.zip" } },
      readFileText: { text: "abc", truncated: true, nextOffset: 3 },
    });
    expect(
      await tools.http({ url: "https://a.dev/f", saveAs: "a.zip", timeoutMs: 120_000 }),
    ).toMatchObject({ status: 200, savedFile: { name: "a.zip" } });
    expect(calls[0]?.input).toMatchObject({
      input: { method: "GET", saveAs: "a.zip", timeoutMs: 120_000 },
    });
    expect(await tools.file_text({ name: "log.txt" })).toBe("abc");
    expect(await tools.file_text({ name: "log.txt", offset: 3, maxChars: 10 })).toEqual({
      text: "abc",
      nextOffset: 3,
    });
    expect(calls[2]?.input).toMatchObject({ input: { name: "log.txt", offset: 3, maxChars: 10 } });
    await expect(tools.http({ method: "TRACE", url: "https://a.dev" })).rejects.toThrow();
  });
});

describe("agent app uploads", () => {
  const files = [{ name: "big.bin", sizeBytes: AGENT_APP_TOTAL_FILE_MAX_BYTES - 10 }];

  it("refuses a file over the per-file or per-app limit before uploading", () => {
    expect(
      agentAppUploadRefusal({
        name: "a",
        sizeBytes: AGENT_APP_RPC_UPLOAD_MAX_BYTES + 1,
        version: 1,
        files: [],
      }),
    ).not.toBeNull();
    expect(
      agentAppUploadRefusal({
        name: "a",
        sizeBytes: AGENT_APP_RPC_UPLOAD_MAX_BYTES + 1,
        version: 2,
        files: [],
      }),
    ).toBeNull();
    expect(agentAppUploadRefusal({ name: "a", sizeBytes: 20, version: 2, files })).not.toBeNull();
    // A file of the same name is replaced, so its size does not count twice.
    expect(agentAppUploadRefusal({ name: "big.bin", sizeBytes: 20, version: 2, files })).toBeNull();
  });

  it("explains each upload status", () => {
    expect(agentAppUploadStatusError(201, "a")).toBeNull();
    const texts = [400, 404, 413, 500].map((status) => agentAppUploadStatusError(status, "a"));
    expect(new Set(texts).size).toBe(4);
  });
});

describe("agent app archive", () => {
  const denied = { _tag: "AgentArchiveError", code: "permission", reason: "Allow it in Manage." };
  const setup = (version: number, answer: () => unknown) => {
    const failures: unknown[] = [];
    const archive = createAgentAppArchive({
      appId: id,
      environmentId: EnvironmentId.make("env"),
      commands: {} as Parameters<typeof createAgentAppArchive>[0]["commands"],
      version: () => version,
      ask: async () => answer() as never,
      fail: (error) => {
        throw new Error(`shown: ${agentAppErrorText(error)}`);
      },
      onFailure: (error) => failures.push(error),
      resolveUrl: (relativeUrl) => `https://env.example${relativeUrl}`,
      now: () => 0,
    });
    return { archive, failures };
  };

  it("keeps a failed view in the document and reports it, but shows a failed action", async () => {
    const { archive, failures } = setup(5, () => {
      throw denied;
    });
    expect(await archive.tools.archive({ view: "chats" })).toEqual({
      view: "error",
      message: "Allow it in Manage.",
    });
    expect(failures).toEqual([denied]);
    expect(agentAppErrorFix(denied)).toBe("permissions");
    await expect(archive.tools.archive_do({ action: "cancel", importId: "i" })).rejects.toThrow(
      "shown: Allow it in Manage.",
    );
  });

  it("asks an older environment for nothing, and signs files on the environment's origin", async () => {
    const old = setup(4, () => {
      throw new Error("asked");
    });
    expect(await old.archive.tools.archive({ view: "chats" })).toMatchObject({
      message: expect.stringContaining("Update T3 Code"),
    });
    const { archive } = setup(5, () => ({
      view: "media-url",
      relativeUrl: "/media/1",
      mimeType: "image/png",
      kind: "image",
      expiresAt: 600_000,
    }));
    expect((await archive.media("m", "original")).url).toBe("https://env.example/media/1");
  });
});

describe("saving agent apps", () => {
  const apps = [
    { id: AgentAppId.make("a"), name: "Weather", sourceThreadId: "thread-1" },
    { id: AgentAppId.make("b"), name: "Weather", sourceThreadId: "thread-2" },
  ];

  it("updates the app saved from the same thread under the same name", () => {
    expect(findSameAgentApp(apps, { name: " weather " }, "thread-2", null)?.id).toBe("b");
    expect(findSameAgentApp(apps, { name: "Weather" }, "thread-3", null)).toBeNull();
    expect(findSameAgentApp(apps, { name: "Other" }, "thread-3", AgentAppId.make("a"))?.id).toBe(
      "a",
    );
  });

  it("reports what an update changes in the app's approvals", () => {
    expect(
      agentAppApprovalChanges(
        {
          hosts: ["a.dev", "b.dev"],
          credentials: [{ name: "KEY", label: "Key" }],
          permissions: ["archive"],
        },
        {
          hosts: ["b.dev", "c.dev"],
          credentials: [{ name: "KEY", label: "Renamed" }],
          agents: true,
          permissions: ["archive", "media"],
        },
      ),
    ).toEqual({
      addedHosts: ["c.dev"],
      removedHosts: ["a.dev"],
      credentialsChanged: false,
      agentsAdded: true,
      addedPermissions: ["media"],
    });
    expect(
      agentAppApprovalChanges(
        { hosts: [], credentials: [], agents: true, permissions: [] },
        { hosts: [], credentials: [], agents: true, permissions: [] },
      ).agentsAdded,
    ).toBe(false);
    expect(
      agentAppApprovalChanges(
        { hosts: [], credentials: [], permissions: [] },
        {
          hosts: [],
          credentials: [{ name: "KEY", label: "Key" }],
          agents: false,
          permissions: [],
        },
      ).credentialsChanged,
    ).toBe(true);
  });

  it("explains a missing credential and a blocked host", () => {
    expect(
      agentAppErrorText({
        _tag: "AgentAppCredentialMissingError",
        credential: "KEY",
        declared: true,
      }),
    ).toBe("The credential KEY is not set yet.");
    expect(agentAppErrorText({ _tag: "AgentAppHostNotAllowedError", host: "x.dev" })).toContain(
      "x.dev",
    );
    expect(agentAppErrorText(new Error("boom"))).toBe("boom");
  });

  it("explains each agent start failure and links the ones Manage fixes", () => {
    const codes = [
      "agents-not-allowed",
      "project-required",
      "too-many-running",
      "hourly-limit",
      "launch-failed",
    ];
    const errors = codes.map((code) => ({ _tag: "AgentAppAgentStartError", code, reason: "x" }));
    expect(new Set(errors.map((error) => agentAppErrorText(error))).size).toBe(5);
    expect(errors.map(agentAppErrorFix)).toEqual(["agents", "agents", null, null, null]);
  });
});
