import type { Effect } from "effect";
import { runAppPromise } from "@/lib/runtime.ts";

/**
 * Runs the Effect of a TanStack Query `queryFn`. Every query in the app runs
 * its Effect through here. Pass the query's signal: TanStack Query aborts it
 * when it cancels the query, and that interrupts the Effect.
 *
 * Call it inside an inline `queryFn` arrow, so the TanStack Query lint rules
 * still see the values that the query function reads.
 */
export function runQueryEffect<A, E>(
  query: Effect.Effect<A, E>,
  signal: AbortSignal,
): Promise<A> {
  return runAppPromise(query, { signal });
}
