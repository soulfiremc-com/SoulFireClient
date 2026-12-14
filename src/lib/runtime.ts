import { ManagedRuntime } from "effect";
import { FetchHttpClient } from "effect/http";

/**
 * Runtime for Effect programs that must cross Promise or long-lived browser
 * boundaries outside React atoms, such as TanStack Query functions, route
 * loaders, stream subscriptions, and canvas helpers. React components use
 * `appRuntime` from `atom-runtime.ts` instead.
 */
export const appManagedRuntime = ManagedRuntime.make(FetchHttpClient.layer);
