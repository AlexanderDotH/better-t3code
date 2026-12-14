import { expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Queue from "effect/Queue";
import * as Semaphore from "effect/Semaphore";
import * as TestClock from "effect/testing/TestClock";

import { makeSharedCalls } from "./sharedCalls.ts";

const setup = Effect.gen(function* () {
  const started = yield* Queue.unbounded<string>();
  const stopped = yield* Queue.unbounded<string>();
  const answer = yield* Deferred.make<void>();
  const ask = yield* makeSharedCalls({
    size: 3,
    gatherMs: 1_000,
    turns: yield* Semaphore.make(1),
    key: (item: string) => item.slice(0, 1),
    run: (items) =>
      Queue.offer(started, items.join()).pipe(
        Effect.andThen(Deferred.await(answer)),
        Effect.as(items.map((item) => `${item}!`)),
        Effect.onInterrupt(() => Queue.offer(stopped, items.join())),
      ),
  });
  const send = (item: string) => ask(item).pipe(Effect.forkChild({ startImmediately: true }));
  return { started, stopped, answer, send };
});

it.effect("keeps taking items until its turn comes, and only of the same kind", () =>
  Effect.gen(function* () {
    const { started, answer, send } = yield* setup;
    const first = yield* send("a1");
    yield* TestClock.adjust("1 second");
    expect(yield* Queue.take(started)).toBe("a1");

    const waiting = [yield* send("a2"), yield* send("b1")];
    yield* TestClock.adjust("1 minute");
    waiting.push(yield* send("a3"), yield* send("a4"), yield* send("a5"));
    yield* TestClock.adjust("1 second");
    expect(yield* Queue.clear(started)).toEqual([]);

    yield* Deferred.succeed(answer, undefined);
    expect(yield* Fiber.join(first)).toBe("a1!");
    expect(yield* Effect.forEach(waiting, Fiber.join)).toEqual(["a2!", "b1!", "a3!", "a4!", "a5!"]);
    expect(yield* Queue.clear(started)).toEqual(["a2,a3,a4", "b1", "a5"]);
  }).pipe(Effect.scoped),
);

it.effect("ends a call only when nobody waits for it any more", () =>
  Effect.gen(function* () {
    const { started, stopped, send } = yield* setup;
    const [one, two, three] = [yield* send("a1"), yield* send("a2"), yield* send("a3")];
    expect(yield* Queue.take(started)).toBe("a1,a2,a3");
    const leftEarly = yield* send("a4");
    yield* Fiber.interruptAll([one, two, leftEarly]);
    expect(yield* Queue.clear(stopped)).toEqual([]);

    yield* Fiber.interrupt(three);
    expect(yield* Queue.clear(stopped)).toEqual(["a1,a2,a3"]);
    yield* send("a5");
    yield* TestClock.adjust("1 second");
    expect(yield* Queue.clear(started)).toEqual(["a5"]);
  }).pipe(Effect.scoped),
);
