import { Option, Effect, Record as Rec } from "effect";
import { desktop } from "@/lib/desktop.ts";
import { externalCall } from "@/lib/external-call.ts";
import type { SavedApiKeyName } from "@/lib/saved-api-key-names.ts";

// Provider API keys that SoulFire keeps on this device after a successful
// connection. The desktop app encrypts them with the operating system keyring.
// The web app, and desktops without a keyring, keep them in localStorage.
const STORAGE_KEYS = {
  "alts-fast": "altsmc-api-key",
  webshare: "webshare-api-key",
  nicealts: "nicealts-api-key",
  localts: "localts-api-key",
  fernan: "fernan-api-key",
} as const satisfies Record<string, SavedApiKeyName>;

export type SavedKeyProvider = keyof typeof STORAGE_KEYS;
const SAVED_KEY_PROVIDERS: readonly string[] = Rec.keys(STORAGE_KEYS);

export function hasSavedApiKey(provider: string): provider is SavedKeyProvider {
  return SAVED_KEY_PROVIDERS.includes(provider);
}

function readLocal(name: SavedApiKeyName): string {
  return Option.getOrElse(
    Option.liftThrowable(() => localStorage.getItem(name) ?? "")(),
    () => "",
  );
}

function writeLocal(name: SavedApiKeyName, key: string): boolean {
  return Option.getOrElse(
    Option.liftThrowable(() => {
      localStorage.setItem(name, key);
      return true;
    })(),
    () => false,
  );
}

function removeLocal(name: SavedApiKeyName): void {
  // Without storage there is nothing to remove.
  Option.liftThrowable(() => {
    localStorage.removeItem(name);
  })();
}

/**
 * Reads the saved key of a provider, or an empty string when there is none.
 * A key that an older version saved in plain text moves into the keyring.
 */
export const getSavedApiKey = Effect.fn("getSavedApiKey")(function* (
  provider: SavedKeyProvider,
) {
  const name = STORAGE_KEYS[provider];
  const local = readLocal(name);
  const secrets = desktop.secrets();
  if (!secrets) return local;
  return yield* Effect.gen(function* () {
    const stored = yield* externalCall(() => secrets.get(name));
    if (stored !== null) {
      if (local) removeLocal(name);
      return stored;
    }
    if (local && (yield* externalCall(() => secrets.set(name, local))))
      removeLocal(name);
    return local;
  }).pipe(
    // Keep using the local copy when the keyring fails.
    Effect.orElseSucceed(() => local),
  );
});

/** Saves a key. Succeeds with false when this device has no usable storage. */
export const saveApiKey = Effect.fn("saveApiKey")(function* (
  provider: SavedKeyProvider,
  key: string,
) {
  const name = STORAGE_KEYS[provider];
  const value = key.trim();
  const secrets = desktop.secrets();
  const inKeyring = secrets
    ? yield* externalCall(() => secrets.set(name, value)).pipe(
        // Fall back to local storage when the keyring fails.
        Effect.orElseSucceed(() => false),
      )
    : false;
  if (!inKeyring) return writeLocal(name, value);
  removeLocal(name);
  return true;
});

export const forgetApiKey = Effect.fn("forgetApiKey")(function* (
  provider: SavedKeyProvider,
) {
  const name = STORAGE_KEYS[provider];
  removeLocal(name);
  const secrets = desktop.secrets();
  if (!secrets) return;
  // The keyring copy stays unreadable without its key.
  yield* externalCall(() => secrets.delete(name)).pipe(
    Effect.catch(() =>
      Effect.logWarning("Could not remove the desktop secret"),
    ),
  );
});
