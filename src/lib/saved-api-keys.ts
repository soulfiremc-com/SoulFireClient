import { Record as Rec } from "effect";
import { desktop } from "@/lib/desktop.ts";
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
  try {
    return localStorage.getItem(name) ?? "";
  } catch {
    return "";
  }
}

function writeLocal(name: SavedApiKeyName, key: string): boolean {
  try {
    localStorage.setItem(name, key);
    return true;
  } catch {
    return false;
  }
}

function removeLocal(name: SavedApiKeyName): void {
  try {
    localStorage.removeItem(name);
  } catch {
    // Without storage there is nothing to remove.
  }
}

export async function getSavedApiKey(
  provider: SavedKeyProvider,
): Promise<string> {
  const name = STORAGE_KEYS[provider];
  const local = readLocal(name);
  const secrets = desktop.secrets();
  if (!secrets) return local;
  try {
    const stored = await secrets.get(name);
    if (stored !== null) {
      if (local) removeLocal(name);
      return stored;
    }
    // Move a key that an older version saved in plain text.
    if (local && (await secrets.set(name, local))) removeLocal(name);
  } catch {
    // Keep using the local copy when the keyring fails.
  }
  return local;
}

/** Saves a key. Returns false when this device has no usable storage. */
export async function saveApiKey(
  provider: SavedKeyProvider,
  key: string,
): Promise<boolean> {
  const name = STORAGE_KEYS[provider];
  const value = key.trim();
  const secrets = desktop.secrets();
  try {
    if (secrets && (await secrets.set(name, value))) {
      removeLocal(name);
      return true;
    }
  } catch {
    // Fall back to local storage when the keyring fails.
  }
  return writeLocal(name, value);
}

export async function forgetApiKey(provider: SavedKeyProvider): Promise<void> {
  const name = STORAGE_KEYS[provider];
  removeLocal(name);
  try {
    await desktop.secrets()?.delete(name);
  } catch {
    // The keyring copy stays unreadable without its key.
  }
}
