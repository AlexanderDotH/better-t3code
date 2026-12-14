import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import type * as Semaphore from "effect/Semaphore";

interface Waiting<Item, Result, E> {
  readonly item: Item;
  readonly result: Deferred.Deferred<Result | undefined, E>;
}

interface Call<Item, Result, E> {
  readonly waiting: Set<Waiting<Item, Result, E>>;
  readonly full: Deferred.Deferred<void>;
  fiber: Fiber.Fiber<void> | undefined;
}

/**
 * Puts items that arrive close together into one call, which keeps taking more while it waits for
 * its turn. An item its answer leaves out gets undefined. The call stops when nobody waits for it
 * any more, so pausing the analysis also ends what it sent.
 */
export const makeSharedCalls = Effect.fnUntraced(function* <Item, Result, E>(options: {
  readonly size: number;
  readonly gatherMs: number;
  readonly turns: Semaphore.Semaphore;
  /** Only items with the same key share a call. */
  readonly key: (item: Item) => string;
  /** Answers in the order of the items. */
  readonly run: (items: ReadonlyArray<Item>) => Effect.Effect<ReadonlyArray<Result | undefined>, E>;
}) {
  const scope = yield* Effect.scope;
  const open = new Map<string, Call<Item, Result, E>>();
  const close = (key: string, call: Call<Item, Result, E>) => {
    if (open.get(key) === call) open.delete(key);
  };

  const perform = (key: string, call: Call<Item, Result, E>) =>
    Deferred.await(call.full).pipe(
      Effect.timeoutOption(options.gatherMs),
      Effect.andThen(
        options.turns.withPermit(
          Effect.suspend(() => {
            close(key, call);
            const waiting = [...call.waiting];
            if (waiting.length === 0) return Effect.void;
            return options.run(waiting.map(({ item }) => item)).pipe(
              Effect.exit,
              Effect.map((exit) => {
                for (const [index, { result }] of waiting.entries()) {
                  Deferred.doneUnsafe(
                    result,
                    Exit.map(exit, (results) => results[index]),
                  );
                }
              }),
            );
          }),
        ),
      ),
    );

  return (item: Item): Effect.Effect<Result | undefined, E> =>
    Effect.suspend(() => {
      const key = options.key(item);
      const known = open.get(key);
      const call: Call<Item, Result, E> = known ?? {
        waiting: new Set(),
        full: Deferred.makeUnsafe(),
        fiber: undefined,
      };
      const entry = { item, result: Deferred.makeUnsafe<Result | undefined, E>() };
      call.waiting.add(entry);
      if (call.waiting.size >= options.size) {
        close(key, call);
        Deferred.doneUnsafe(call.full, Exit.void);
      } else if (known === undefined) open.set(key, call);
      const started =
        known === undefined
          ? perform(key, call).pipe(
              Effect.forkIn(scope),
              Effect.map((fiber) => {
                call.fiber = fiber;
              }),
            )
          : Effect.void;
      return started.pipe(
        Effect.andThen(Deferred.await(entry.result)),
        Effect.onInterrupt(() => {
          call.waiting.delete(entry);
          if (call.waiting.size > 0) return Effect.void;
          close(key, call);
          return call.fiber === undefined ? Effect.void : Fiber.interrupt(call.fiber);
        }),
      );
    });
});
