import { Effect, Semaphore } from "effect";

/**
 * One permit per synchronous UI or desktop owner, allocated on the first run.
 * Competing first callers always use the same winner, even across a fiber yield.
 */
export function serialAccess() {
  let gate: Semaphore.Semaphore | undefined;
  return <A, E, R>(task: Effect.Effect<A, E, R>) =>
    Effect.suspend(() => {
      if (gate) return gate.withPermit(task);
      return Effect.flatMap(Semaphore.make(1), (candidate) => {
        gate ??= candidate;
        return gate.withPermit(task);
      });
    });
}
