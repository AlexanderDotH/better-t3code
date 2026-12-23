import { AuthEnvironmentScope, WS_METHODS, WsRpcGroup } from "@t3tools/contracts";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Headers from "effect/http/Headers";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as RpcMessage from "effect/rpc/RpcMessage";
import * as RpcSchema from "effect/rpc/RpcSchema";
import * as RpcServer from "effect/rpc/RpcServer";
import * as Stream from "effect/Stream";
import * as Tracer from "effect/Tracer";

import * as RpcAuthorization from "../auth/RpcAuthorization.ts";
import * as RpcInstrumentation from "../observability/RpcInstrumentation.ts";
import { BETTER_T3_WS_RPC_TAGS } from "./wsTags.ts";

/** Calls every method the contract lists and returns those whose handler ran. */
const methodsReachedWith = Effect.fnUntraced(function* (
  scopes: ReadonlyArray<AuthEnvironmentScope>,
) {
  const reached = new Set<string>();
  const answers = yield* Queue.unbounded<string>();
  const handlers = Object.fromEntries(
    Array.from(WsRpcGroup.requests.values(), (rpc) => {
      const reach = Effect.sync(() => reached.add(rpc._tag));
      const isStream = RpcSchema.isStreamSchema(rpc.successSchema);
      return [rpc._tag, () => (isStream ? Stream.fromEffectDrain(reach) : reach)];
    }),
  );
  const server = yield* RpcServer.makeNoSerialization(WsRpcGroup, {
    disableFatalDefects: true,
    onFromServer: (message) => Queue.offer(answers, message._tag),
  }).pipe(
    Effect.provide(
      Layer.merge(WsRpcGroup.toLayer(handlers as never), RpcAuthorization.layer(scopes)),
    ),
  );
  let id = 0;
  for (const rpc of WsRpcGroup.requests.values()) {
    id += 1;
    // Unserialized, so no method needs a valid payload to get as far as its permission check.
    yield* server.write(0, {
      _tag: "Request",
      id: RpcMessage.RequestId(id),
      tag: rpc._tag,
      payload: {} as never,
      headers: Headers.empty,
    });
    expect(yield* Queue.take(answers), rpc._tag).toBe("Exit");
  }
  return reached;
}, Effect.scoped);

it.effect("keeps every method from a session without permissions", () =>
  Effect.gen(function* () {
    expect([...(yield* methodsReachedWith([]))]).toEqual([]);

    const reached = yield* methodsReachedWith(AuthEnvironmentScope.literals);
    expect(BETTER_T3_WS_RPC_TAGS.filter((tag) => !reached.has(tag))).toEqual([]);
  }),
);

it.effect("leaves no trace of a call that answers with a 1Password value", () =>
  Effect.gen(function* () {
    const traced: Array<string> = [];
    const tracer = Tracer.make({
      span: (options) => {
        traced.push(options.name);
        return new Tracer.NativeSpan(options);
      },
    });
    const instrument = yield* RpcInstrumentation.RpcInstrumentation;
    const handler = Effect.void.pipe(Effect.withSpan("handler"));
    for (const tag of [WS_METHODS.vaultSearch, WS_METHODS.vaultReveal]) {
      yield* instrument(handler as never, { rpc: WsRpcGroup.requests.get(tag) } as never).pipe(
        Effect.withTracer(tracer),
      );
    }
    expect(traced).toEqual([`ws.rpc.${WS_METHODS.vaultSearch}`, "handler"]);
  }).pipe(Effect.provide(RpcInstrumentation.rpcInstrumentationLayer)),
);
