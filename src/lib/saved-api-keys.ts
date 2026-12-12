import { Record as Rec } from "effect";

// Provider API keys that SoulFire keeps on this device after a successful
// connection. The storage names stay stable so saved keys survive updates.
const STORAGE_KEYS = {
  "alts-fast": "altsmc-api-key",
  webshare: "webshare-api-key",
  nicealts: "nicealts-api-key",
} as const;

export type SavedKeyProvider = keyof typeof STORAGE_KEYS;
const SAVED_KEY_PROVIDERS: readonly string[] = Rec.keys(STORAGE_KEYS);

export function hasSavedApiKey(provider: string): provider is SavedKeyProvider {
  return SAVED_KEY_PROVIDERS.includes(provider);
}

export function getSavedApiKey(provider: SavedKeyProvider): string {
  try {
    return localStorage.getItem(STORAGE_KEYS[provider]) ?? "";
  } catch {
    return "";
  }
}

/** Saves a key. Returns false when this device has no usable storage. */
export function saveApiKey(provider: SavedKeyProvider, key: string): boolean {
  try {
    localStorage.setItem(STORAGE_KEYS[provider], key.trim());
    return true;
  } catch {
    return false;
  }
}

export function forgetApiKey(provider: SavedKeyProvider): void {
  try {
    localStorage.removeItem(STORAGE_KEYS[provider]);
  } catch {
    // Without storage there is nothing to forget.
  }
}
