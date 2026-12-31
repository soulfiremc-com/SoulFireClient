import {
  Clock,
  Random,
  type Effect,
  type Fiber,
  Layer,
  ManagedRuntime,
} from "effect";
import { SecureRandom } from "effect/crypto";
import { FetchHttpClient, type HttpClient } from "effect/http";

/**
 * Runtime for Effect programs that must cross Promise or long-lived browser
 * boundaries outside React atoms, such as TanStack Query functions, route
 * loaders, stream subscriptions, and canvas helpers. Code runs Effects here
 * through `runAppPromise` and `forkApp`. React components use `appRuntime`
 * from `atom-runtime.ts` instead.
 */
const appManagedRuntime = FetchHttpClient.layer.pipe(
  Layer.merge(SecureRandom.layerWebCrypto),
  ManagedRuntime.make,
);

/** Synchronous store updates and host callbacks must return their clock or ID value immediately. */
function readAppValue<A>(
  effect: Effect.Effect<A, never, SecureRandom.SecureRandom>,
): A {
  // oxlint-disable-next-line eslint/no-restricted-properties -- Host callbacks cannot await their return value. Only use synchronous, infallible services here.
  return appManagedRuntime.runSync(effect);
}

export const readClockMillis = () => readAppValue(Clock.currentTimeMillis);

export const randomFraction = () => readAppValue(Random.next);

export const randomId = () =>
  readAppValue(SecureRandom.SecureRandom.use((random) => random.uuidV4()));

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
  options?: { readonly signal?: AbortSignal },
): Fiber.Fiber<A, E> {
  // oxlint-disable-next-line eslint/no-restricted-properties -- The one place where synchronous callers outside React atoms start a fiber.
  return appManagedRuntime.runFork(effect, options);
}
