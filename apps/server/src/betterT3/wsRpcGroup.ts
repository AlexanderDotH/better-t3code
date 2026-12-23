import { WsRpcGroup } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as RpcSchema from "effect/rpc/RpcSchema";

import { RpcInstrumentation } from "../observability/RpcInstrumentation.ts";

// The contract's group authorizes every call; instrumentation wraps that, as in the server's own group.
const ServerWsRpcGroup = WsRpcGroup.middleware(RpcInstrumentation);
type ServerWsRpc = RpcGroup.Rpcs<typeof ServerWsRpcGroup>;
const serverWsRpcs = Array.from(ServerWsRpcGroup.requests.values());

/**
 * TypeScript scans every RPC of a group for every handler and gives up near 200, so handlers are
 * written against small groups.
 */
export const pickWsRpcGroup = <const Tags extends ReadonlyArray<ServerWsRpc["_tag"]>>(
  tags: Tags,
) => {
  const tagSet = new Set<string>(tags);
  return RpcGroup.make(
    ...serverWsRpcs.filter((rpc): rpc is Extract<ServerWsRpc, { readonly _tag: Tags[number] }> =>
      tagSet.has(rpc._tag),
    ),
  );
};

type Answer<R> =
  Rpc.Success<R> extends Stream.Stream<infer A, infer E>
    ? Stream.Stream<A, E | Rpc.Error<R>>
    : Effect.Effect<Rpc.Success<R>, Rpc.Error<R>>;

type HandlerWrappers<R extends Rpc.Any> = {
  readonly [Current in R as Current["_tag"]]: (
    input: Rpc.Payload<Current>,
    next: (input: Rpc.Payload<Current>) => Answer<Current>,
  ) => Answer<Current>;
};

type AnyAnswer = Effect.Effect<{}, Error> | Stream.Stream<unknown, Error>;
type AnyWrapper = (input: unknown, next: (input: unknown) => AnyAnswer) => AnyAnswer;

/** A handler may also answer with a deferred value or a queue of items; wrappers see neither. */
const settle = (
  rpc: Rpc.AnyWithProps,
  answer: ReturnType<Rpc.Handler<string>["handler"]>,
): AnyAnswer => {
  const result: AnyAnswer = Rpc.unwrap(answer);
  if (Stream.isStream(result)) return result;
  if (RpcSchema.isStreamSchema(rpc.successSchema)) {
    return Stream.unwrap(
      Effect.map(result, (queue) => Stream.fromQueue(queue as Queue.Dequeue<unknown>)),
    );
  }
  return Effect.filterOrElse(
    result,
    (value) => !Deferred.isDeferred(value),
    (value) => Deferred.await(value as Deferred.Deferred<{}, Error>),
  );
};

/**
 * Puts rules in front of handlers that are already registered. The registered entry keeps its
 * context, so each request still brings its own span and scope.
 */
export const layerWrappedHandlers = <R extends Rpc.Any, E, Services>(
  group: RpcGroup.RpcGroup<R>,
  build: Effect.Effect<HandlerWrappers<R>, E, Services>,
) =>
  Layer.effectContext(
    Effect.gen(function* () {
      const registered = yield* Effect.context<Rpc.ToHandler<R>>();
      const wrappers = (yield* build) as unknown as Readonly<Record<string, AnyWrapper>>;
      const wrapped = new Map<string, Rpc.Handler<string>>();
      for (const rpc of group.requests.values() as Iterable<Rpc.Any>) {
        const entry = registered.mapUnsafe.get(rpc.key) as Rpc.Handler<string>;
        wrapped.set(rpc.key, {
          ...entry,
          handler: (payload, options) =>
            wrappers[rpc._tag]!(payload, (input) =>
              settle(rpc as Rpc.AnyWithProps, entry.handler(input, options)),
            ),
        });
      }
      return Context.makeUnsafe<Rpc.ToHandler<R>>(wrapped);
    }),
  );
