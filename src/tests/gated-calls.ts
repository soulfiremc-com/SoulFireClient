import { Deferred, Effect } from "effect";

const settle = Effect.sleep("10 millis");

/**
 * Fake server calls that record their order and wait until the test releases
 * them one at a time.
 */
export function gatedCalls() {
  const order: string[] = [];
  const gates: Deferred.Deferred<undefined>[] = [];
  /** Records the start, waits for the release, then records the end. */
  const hold = (name: string) =>
    Effect.gen(function* () {
      order.push(`start ${name}`);
      const held = yield* Deferred.make<undefined>();
      gates.push(held);
      yield* Deferred.await(held);
      order.push(`end ${name}`);
    });
  /** Lets queued work reach its call, releases the oldest call and lets its result settle. */
  const releaseNext = Effect.gen(function* () {
    yield* settle;
    const next = gates.shift();
    if (next !== undefined) yield* Deferred.succeed(next, undefined);
    yield* settle;
  });
  return { order, hold, releaseNext };
}
