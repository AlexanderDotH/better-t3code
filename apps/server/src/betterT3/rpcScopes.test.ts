import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthPreviewOperateScope,
  AuthProvidersManageScope,
  AuthSettingsWriteScope,
  AuthTerminalOperateScope,
  ProjectId,
  WS_METHODS,
  WsRpcGroup,
} from "@t3tools/contracts";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as RpcTest from "effect/rpc/RpcTest";

import { RPC_REQUIRED_SCOPES, requiredScopeForRpcMethod } from "../auth/RpcAuthorization.ts";
import * as RpcAuthorization from "../auth/RpcAuthorization.ts";

describe("RPC authorization scopes", () => {
  it("requires preview operation permission to pick page content", () => {
    expect(requiredScopeForRpcMethod(WS_METHODS.previewPickElementAt)).toBe(
      AuthPreviewOperateScope,
    );
  });

  it("lets readers ask project knowledge but only operators change its notes", () => {
    for (const method of [
      WS_METHODS.projectKnowledgeFind,
      WS_METHODS.projectKnowledgePlace,
      WS_METHODS.projectKnowledgeMap,
      WS_METHODS.projectKnowledgeGraph,
      WS_METHODS.projectKnowledgeNotes,
    ]) {
      expect(requiredScopeForRpcMethod(method)).toBe(AuthOrchestrationReadScope);
    }
    for (const method of [
      WS_METHODS.projectKnowledgeSaveNote,
      WS_METHODS.projectKnowledgeDeleteNote,
    ]) {
      expect(requiredScopeForRpcMethod(method)).toBe(AuthOrchestrationOperateScope);
    }
  });

  it("keeps 1Password items, which are a whole account's credentials, behind provider management", () => {
    for (const method of [
      WS_METHODS.vaultSubscribeStatus,
      WS_METHODS.vaultSearch,
      WS_METHODS.vaultReadItem,
      WS_METHODS.vaultReveal,
      WS_METHODS.vaultReload,
    ]) {
      expect(requiredScopeForRpcMethod(method)).toBe(AuthProvidersManageScope);
    }
  });

  it("rejects unknown RPC method names", () => {
    for (const method of ["server.notRegistered", "toString", "constructor"]) {
      expect(() => requiredScopeForRpcMethod(method)).toThrow(
        `RPC method ${method} has no declared authorization scope.`,
      );
    }
  });
});

it.effect(
  "extension actions require both terminal and orchestration access before invoking package code",
  () =>
    Effect.gen(function* () {
      const tag = WS_METHODS.extensionsCommand;
      const group = WsRpcGroup.omit(
        ...[...WsRpcGroup.requests.keys()].filter(
          (key): key is Exclude<keyof typeof RPC_REQUIRED_SCOPES, typeof tag> => key !== tag,
        ),
      );
      const calls: string[] = [];
      const handler = group.toLayerHandler(tag, (input) =>
        Effect.sync(() => {
          calls.push(input.op);
          return {};
        }),
      );
      const client = (scopes: Parameters<typeof RpcAuthorization.layer>[0]) =>
        RpcTest.makeClient(group).pipe(
          Effect.provide(Layer.merge(handler, RpcAuthorization.layer(scopes))),
        );
      for (const [held, missing] of [
        [AuthOrchestrationOperateScope, AuthTerminalOperateScope],
        [AuthTerminalOperateScope, AuthOrchestrationOperateScope],
      ] as const) {
        const limited = yield* client([held]);
        expect(yield* limited[tag]({ op: "activate" }).pipe(Effect.flip)).toMatchObject({
          requiredPermission: missing,
        });
      }
      expect(calls).toEqual([]);
      const full = yield* client([AuthTerminalOperateScope, AuthOrchestrationOperateScope]);
      yield* full[tag]({ op: "activate" });
      expect(calls).toEqual(["activate"]);
    }).pipe(Effect.scoped),
);

it.effect("requires provider management before a vault search reaches its handler", () =>
  Effect.gen(function* () {
    const search = WS_METHODS.vaultSearch;
    const group = WsRpcGroup.omit(
      ...[...WsRpcGroup.requests.keys()].filter(
        (tag): tag is Exclude<keyof typeof RPC_REQUIRED_SCOPES, typeof search> => tag !== search,
      ),
    );
    let searched = false;
    const handler = group.toLayerHandler(search, () =>
      Effect.sync(() => {
        searched = true;
        return { items: [], total: 0, offset: 0 };
      }),
    );
    const user = yield* RpcTest.makeClient(group).pipe(
      Effect.provide(
        Layer.merge(
          handler,
          RpcAuthorization.layer([AuthOrchestrationReadScope, AuthOrchestrationOperateScope]),
        ),
      ),
    );
    expect(yield* user[search]({}).pipe(Effect.flip)).toMatchObject({
      requiredPermission: AuthProvidersManageScope,
    });
    expect(searched).toBe(false);

    const manager = yield* RpcTest.makeClient(group).pipe(
      Effect.provide(Layer.merge(handler, RpcAuthorization.layer([AuthProvidersManageScope]))),
    );
    expect(yield* manager[search]({})).toEqual({ items: [], total: 0, offset: 0 });
  }).pipe(Effect.scoped),
);

it.effect(
  "denies storage and speech vocabulary cleanup before the handler without settings permission",
  () =>
    Effect.gen(function* () {
      const tested = [
        WS_METHODS.serverRunStorageCleanup,
        WS_METHODS.speechClearLearnedVocabulary,
      ] as const;
      const group = WsRpcGroup.omit(
        ...[...WsRpcGroup.requests.keys()].filter(
          (tag): tag is Exclude<keyof typeof RPC_REQUIRED_SCOPES, (typeof tested)[number]> =>
            !(tested as readonly string[]).includes(tag),
        ),
      );
      let handled = false;
      const client = yield* RpcTest.makeClient(group).pipe(
        Effect.provide(
          Layer.mergeAll(
            group.toLayerHandler(WS_METHODS.speechClearLearnedVocabulary, () =>
              Effect.sync(() => {
                handled = true;
              }),
            ),
            group.toLayerHandler(WS_METHODS.serverRunStorageCleanup, () =>
              Effect.sync(() => {
                handled = true;
                return {
                  trigger: "manual" as const,
                  startedAt: "2026-10-09T12:00:00.000Z",
                  finishedAt: "2026-10-09T12:00:00.000Z",
                  entries: [],
                  counts: { removed: 0, kept: 0, failed: 0 },
                  omittedCount: 0,
                  bytesFreed: 0,
                };
              }),
            ),
            RpcAuthorization.layer([AuthOrchestrationReadScope]),
          ),
        ),
      );
      expect(yield* client[WS_METHODS.serverRunStorageCleanup]({}).pipe(Effect.flip)).toMatchObject(
        {
          requiredPermission: AuthSettingsWriteScope,
        },
      );
      expect(handled).toBe(false);
      expect(
        yield* client[WS_METHODS.speechClearLearnedVocabulary]({
          projectId: ProjectId.make("speech-project"),
        }).pipe(Effect.flip),
      ).toMatchObject({
        requiredPermission: AuthSettingsWriteScope,
      });
      expect(handled).toBe(false);
    }).pipe(Effect.scoped),
);
