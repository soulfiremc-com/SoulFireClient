import type { SavedApiKeyName } from "../../src/lib/saved-api-key-names";

/** Operating system encryption, such as Electron's safeStorage. */
export interface SecretCipher {
  available: () => Promise<boolean>;
  encrypt: (plainText: string) => Promise<Buffer>;
  decrypt: (
    encrypted: Buffer,
  ) => Promise<{ result: string; shouldReEncrypt: boolean }>;
}

/** Persistent storage for encrypted values, encoded as base64. */
export interface SecretBackend {
  get: (name: SavedApiKeyName) => string | undefined;
  set: (name: SavedApiKeyName, value: string) => void;
  delete: (name: SavedApiKeyName) => void;
}

/**
 * Keeps provider API keys encrypted at rest. Without operating system
 * encryption it stores nothing, so the renderer keeps its own fallback.
 */
export class SecretStore {
  private readonly cipher: SecretCipher;
  private readonly backend: SecretBackend;

  constructor(cipher: SecretCipher, backend: SecretBackend) {
    this.cipher = cipher;
    this.backend = backend;
  }

  async get(name: SavedApiKeyName): Promise<string | null> {
    const stored = this.backend.get(name);
    if (stored === undefined || !(await this.cipher.available())) return null;
    try {
      const { result, shouldReEncrypt } = await this.cipher.decrypt(
        Buffer.from(stored, "base64"),
      );
      if (shouldReEncrypt) await this.set(name, result);
      return result;
    } catch {
      // A changed OS keyring cannot decrypt old values. Drop the stale copy.
      this.backend.delete(name);
      return null;
    }
  }

  async set(name: SavedApiKeyName, value: string): Promise<boolean> {
    if (!(await this.cipher.available())) return false;
    const encrypted = await this.cipher.encrypt(value);
    this.backend.set(name, encrypted.toString("base64"));
    return true;
  }

  delete(name: SavedApiKeyName): void {
    this.backend.delete(name);
  }
}
