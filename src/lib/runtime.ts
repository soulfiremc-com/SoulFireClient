import { type Effect, type Fiber, ManagedRuntime } from "effect";
import { FetchHttpClient, type HttpClient } from "effect/http";

/**
 * Runtime for Effect programs that must cross Promise or long-lived browser
 * boundaries outside React atoms, such as TanStack Query functions, route
 * loaders, stream subscriptions, and canvas helpers. Code runs Effects here
 * through `runAppPromise` and `forkApp`. React components use `appRuntime`
 * from `atom-runtime.ts` instead.
 */
const appManagedRuntime = ManagedRuntime.make(FetchHttpClient.layer);

/**
 * Runs an Effect for a caller that must get a Promise, such as a TanStack
 * Query `queryFn` or a TanStack Router `beforeLoad`. Pass a signal to
 * interrupt the Effect when the caller cancels.
 */
export function runAppPromise<A, E>(
  effect: Effect.Effect<A, E, HttpClient.HttpClient>,
  options?: { readonly signal?: AbortSignal },
): Promise<A> {
  // oxlint-disable-next-line eslint/no-restricted-properties -- The one place where Promise-based framework callbacks outside React atoms run their Effects.
  return appManagedRuntime.runPromise(effect, options);
}

/**
 * Starts an Effect on its own fiber for synchronous code that cannot wait for
 * it, such as a React effect that starts a long-lived session or a per-frame
 * decoder callback.
 */
export function forkApp<A, E>(
  effect: Effect.Effect<A, E, HttpClient.HttpClient>,
): Fiber.Fiber<A, E> {
  // oxlint-disable-next-line eslint/no-restricted-properties -- The one place where synchronous callers outside React atoms start a fiber.
  return appManagedRuntime.runFork(effect);
}
