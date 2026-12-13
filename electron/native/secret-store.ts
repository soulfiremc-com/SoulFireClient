import { Schema } from "effect";
import { TaggedError as TaggedFailure } from "effect/Schema";
import type { SavedApiKeyName } from "../../src/lib/saved-api-key-names";

/** Operating system encryption, such as Electron's safeStorage. */
export interface SecretCipher {
  available: () => Promise<boolean>;
  encrypt: (plainText: string) => Promise<Buffer>;
  decrypt: (
    encrypted: Buffer,
  ) => Promise<{ result: string; shouldReEncrypt: boolean }>;
}

/** The cipher read a stored value but cannot decrypt it, now or later. */
export class UndecryptableSecretError extends TaggedFailure<
  UndecryptableSecretError,
  { readonly brand: unique symbol }
>()("UndecryptableSecretError", { message: Schema.String }) {}

// Electron rejects with this message when the ciphertext does not match the
// current OS key. Other failures, such as a locked keyring, may pass later.
const UNDECRYPTABLE_MESSAGE = "Error while decrypting the ciphertext";

/** Marks Electron safeStorage errors that mean the value is lost for good. */
export function classifyDecryptError(error: unknown): unknown {
  return error instanceof Error && error.message.includes(UNDECRYPTABLE_MESSAGE)
    ? UndecryptableSecretError.make({ message: error.message })
    : error;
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
    } catch (error) {
      // A changed OS keyring cannot decrypt old values. Drop the stale copy,
      // but keep values that a temporary failure could not read.
      if (Schema.is(UndecryptableSecretError)(error)) this.backend.delete(name);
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
