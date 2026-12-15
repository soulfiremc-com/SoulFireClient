import { forkApp } from "@/lib/runtime";
import { externalCall } from "@/lib/external-call";
import { Console, Effect } from "effect";
import { SecureRandom } from "effect/crypto";
import { desktop, isDesktopApp } from "@/lib/desktop";
import type { QueryClient } from "@tanstack/react-query";

const SESSION_KEY = "query-session:v1";
const SESSION_CHANGE_EVENT = "soulfire:query-session-change";

export function getQuerySessionId() {
  const saved = globalThis.localStorage.getItem(SESSION_KEY);
  if (saved) return saved;
  const id = SecureRandom.uuidV4Unsafe();
  globalThis.localStorage.setItem(SESSION_KEY, id);
  return id;
}

export function resetQuerySession() {
  globalThis.localStorage.setItem(SESSION_KEY, SecureRandom.uuidV4Unsafe());
  globalThis.dispatchEvent(new Event(SESSION_CHANGE_EVENT));
}

/**
 * Calls `onChange` after this tab changes the signed-in session, once the
 * new credentials are stored. Use it with `useSyncExternalStore` to react to
 * sign-in, sign-out, and impersonation.
 */
export function subscribeToQuerySession(onChange: () => void) {
  globalThis.addEventListener(SESSION_CHANGE_EVENT, onChange);
  return () => {
    globalThis.removeEventListener(SESSION_CHANGE_EVENT, onChange);
  };
}

/**
 * Clears the query cache when the signed-in session changes. The tab that
 * changed the session keeps running. Other tabs see the storage event and
 * reload, so they never show data from the previous session.
 */
export function synchronizeQuerySession(queryClient: QueryClient) {
  let sessionId = getQuerySessionId();
  const discardPreviousSession = () => {
    const current = getQuerySessionId();
    if (current === sessionId) return false;
    sessionId = current;
    queryClient.clear();
    if (isDesktopApp())
      forkApp(
        externalCall(() => desktop.cast.stopAll()).pipe(
          Effect.catch((error) => Console.error(error.cause)),
        ),
      );
    return true;
  };
  const onLocalChange = () => {
    discardPreviousSession();
  };
  const onStorage = (event: StorageEvent) => {
    if (
      event.storageArea !== globalThis.localStorage ||
      (event.key !== SESSION_KEY && event.key !== null)
    )
      return;
    if (discardPreviousSession()) globalThis.location.reload();
  };
  globalThis.addEventListener(SESSION_CHANGE_EVENT, onLocalChange);
  globalThis.addEventListener("storage", onStorage);
  return () => {
    globalThis.removeEventListener(SESSION_CHANGE_EVENT, onLocalChange);
    globalThis.removeEventListener("storage", onStorage);
  };
}
