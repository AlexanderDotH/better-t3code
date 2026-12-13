import { describe, expect, it } from "vite-plus/test";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";

import { AssetCreateUrlResult, AttachmentCreateUploadUrlResult } from "./assets.ts";
import { clientRpcRequiredScopes } from "./clientRpcPermissions.ts";
import { ORCHESTRATION_V2_WS_METHODS } from "./orchestrationV2.ts";
import { WS_METHODS, WsRpcGroup, WsSubscribeServerConfigRpc } from "./rpc.ts";

const projectWriteRpc = WsRpcGroup.requests.get(WS_METHODS.projectsWriteFile);
if (projectWriteRpc === undefined) throw new Error("projects.writeFile is not registered");
const decodeProjectWriteError = Schema.decodeSync(projectWriteRpc.errorSchema);

const projectKnowledgeFindRpc = WsRpcGroup.requests.get(WS_METHODS.projectKnowledgeFind);
if (projectKnowledgeFindRpc === undefined)
  throw new Error("projectKnowledge.find is not registered");
const decodeProjectKnowledgeFind = Schema.decodeSync(projectKnowledgeFindRpc.payloadSchema);
const decodeSubscribeServerConfig = Schema.decodeUnknownSync(
  WsSubscribeServerConfigRpc.payloadSchema,
);

describe("WebSocket RPC contracts", () => {
  it("only accepts asset and upload URLs on their own server routes", () => {
    const decodeAsset = Schema.decodeUnknownExit(AssetCreateUrlResult);
    const decodeUpload = Schema.decodeUnknownExit(AttachmentCreateUploadUrlResult);
    const expiresAt = 10_000;

    expect(
      Exit.isSuccess(
        decodeAsset({ relativeUrl: "/api/assets/token.sig/my%20file.png", expiresAt }),
      ),
    ).toBe(true);
    expect(
      Exit.isSuccess(
        decodeUpload({
          relativeUrl: "/api/attachments/upload/token.sig",
          expiresAt,
          attachmentId: "attachment",
        }),
      ),
    ).toBe(true);

    for (const relativeUrl of [
      "data:text/plain,hello",
      "file:///tmp/document",
      "https://other.example/document",
      "//other.example/document",
      "/api/assets/token/../../../other",
    ]) {
      expect(Exit.isFailure(decodeAsset({ relativeUrl, expiresAt }))).toBe(true);
      expect(
        Exit.isFailure(decodeUpload({ relativeUrl, expiresAt, attachmentId: "attachment" })),
      ).toBe(true);
    }
  });

  it("rejects server-internal commands sent to dispatchCommand", () => {
    const dispatchCommand = WsRpcGroup.requests.get(ORCHESTRATION_V2_WS_METHODS.dispatchCommand);
    if (dispatchCommand === undefined) throw new Error("dispatchCommand is not registered");
    const decode = Schema.decodeUnknownExit(dispatchCommand.payloadSchema);

    expect(
      Exit.isFailure(
        decode({
          type: "checkpoint.rollback.fail",
          commandId: "forged-rollback-failure",
          threadId: "thread-1",
          requestId: "rollback-1",
          message: "Forged failure.",
        }),
      ),
    ).toBe(true);
    expect(
      Exit.isFailure(
        decode({
          type: "prepared-run.reasoning.complete",
          commandId: "forged-reasoning",
          threadId: "thread-1",
          runId: "run-1",
          selection: { instanceId: "codex", model: "gpt-6-astra" },
        }),
      ),
    ).toBe(true);
    for (const command of [
      {
        type: "thread.plan-mode.enter",
        commandId: "internal-plan-mode",
        threadId: "thread-1",
        runId: "run-1",
        attemptId: "attempt-1",
        providerInstanceId: "codex",
      },
      {
        type: "run.output.submit",
        commandId: "internal-output",
        threadId: "thread-1",
        runId: "run-1",
        value: { result: true },
      },
    ]) {
      expect(Exit.isFailure(decode(command))).toBe(true);
    }
    expect(
      Exit.isSuccess(
        decode({
          type: "checkpoint.rollback",
          commandId: "rollback-1",
          threadId: "thread-1",
          scopeId: "scope-1",
          checkpointId: "checkpoint-1",
        }),
      ),
    ).toBe(true);
  });

  it("retains guards for vault operations and upstream credential resolution", () => {
    expect(clientRpcRequiredScopes(WS_METHODS.vaultReadItem, undefined)).toEqual([
      "providers:manage",
    ]);
    expect(clientRpcRequiredScopes(WS_METHODS.serverCheckSecretSource, undefined)).toEqual([
      "settings:write",
      "providers:manage",
    ]);
  });

  it("carries revision conflicts through the project write RPC", () => {
    const decoded = decodeProjectWriteError({
      _tag: "ProjectWriteConflictError",
      cwd: "/workspace",
      relativePath: "notes.txt",
      expectedRevision: "before",
      actualRevision: "after",
    });
    expect(decoded).toMatchObject({ _tag: "ProjectWriteConflictError", actualRevision: "after" });
  });

  it("lets the server pick a new worktree's folder", () => {
    const createWorktree = WsRpcGroup.requests.get(WS_METHODS.vcsCreateWorktree);
    if (createWorktree === undefined) throw new Error("vcs.createWorktree is not registered");
    const decode = Schema.decodeUnknownExit(createWorktree.payloadSchema);
    const request = { cwd: "/repo", refName: "main", newRefName: "feature/x" };

    expect(Exit.isSuccess(decode({ ...request, path: null }))).toBe(true);
    expect(Exit.isFailure(decode({ ...request, path: "/repo/.git/hooks" }))).toBe(true);
  });
});

describe("subscribeServerConfig payload compatibility", () => {
  it("is accepted by a server whose schema predates the field", () => {
    const oldServerPayload = Schema.Struct({});
    const decoded = Schema.decodeExit(oldServerPayload)({ environmentThemes: true });
    expect(Exit.isSuccess(decoded)).toBe(true);
  });

  it("is carried by a server that declares it", () => {
    const decoded = decodeSubscribeServerConfig({
      environmentThemes: true,
    });
    expect(decoded).toEqual({ environmentThemes: true });
  });

  it("stays optional, so a client that never sends it still subscribes", () => {
    const decoded = decodeSubscribeServerConfig({});
    expect(decoded).toEqual({});
  });
});

describe("Project knowledge RPCs", () => {
  it("drops client workspace roots from the scope and guards note writes", () => {
    expect(
      decodeProjectKnowledgeFind({
        scope: { projectId: "project-1", threadId: "thread-1", workspaceRoot: "/untrusted" },
        query: "authentication",
      }),
    ).toEqual({ scope: { projectId: "project-1", threadId: "thread-1" }, query: "authentication" });
    expect(clientRpcRequiredScopes(WS_METHODS.projectKnowledgeFind, undefined)).toEqual([]);
    for (const method of [
      WS_METHODS.projectKnowledgeSaveNote,
      WS_METHODS.projectKnowledgeDeleteNote,
    ]) {
      expect(clientRpcRequiredScopes(method, undefined)).toEqual(["orchestration:operate"]);
    }
  });
});
