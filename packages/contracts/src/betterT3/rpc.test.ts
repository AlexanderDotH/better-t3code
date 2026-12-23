import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { clientRpcRequiredScopes } from "../clientRpcPermissions.ts";
import { ORCHESTRATION_V2_WS_METHODS } from "../orchestrationV2.ts";
import {
  RpcScopeAuthorization,
  WS_METHODS,
  WsRpcGroup,
  WsSubscribeServerConfigRpc,
} from "../rpc.ts";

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
  it("retains guards for vault operations and upstream credential resolution", () => {
    expect(clientRpcRequiredScopes(WS_METHODS.vaultReadItem, undefined)).toEqual([
      "providers:manage",
    ]);
    expect(clientRpcRequiredScopes(WS_METHODS.serverCheckSecretSource, undefined)).toEqual([
      "settings:write",
      "providers:manage",
    ]);
  });

  it("asks for the thread grant when a new worktree belongs to a thread", () => {
    const worktree = { cwd: "/repo", refName: "feature", path: null };
    expect(clientRpcRequiredScopes(WS_METHODS.vcsCreateWorktree, worktree)).toEqual([
      "source-control:write",
    ]);
    expect(
      clientRpcRequiredScopes(WS_METHODS.vcsCreateWorktree, { ...worktree, threadId: "thread" }),
    ).toEqual(["source-control:write", "orchestration:operate"]);
  });

  it("guards a message retry and leaves the other thread commands to the server", () => {
    const { dispatchCommand } = ORCHESTRATION_V2_WS_METHODS;
    expect(clientRpcRequiredScopes(dispatchCommand, { type: "message.retry" })).toEqual([
      "orchestration:operate",
    ]);
    expect(clientRpcRequiredScopes(dispatchCommand, { type: "message.dispatch" })).toEqual([]);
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

describe("WsRpcGroup", () => {
  it("checks the permission of every method, the fork's included", () => {
    const unchecked = [...WsRpcGroup.requests.values()].filter(
      (rpc) => !rpc.middlewares.has(RpcScopeAuthorization),
    );
    expect(unchecked.map((rpc) => rpc._tag)).toEqual([]);
  });

  it("gives each method a name of its own", () => {
    const names = [...Object.values(WS_METHODS), ...Object.values(ORCHESTRATION_V2_WS_METHODS)];
    expect(names.filter((name, index) => names.indexOf(name) !== index)).toEqual([]);
  });
});
