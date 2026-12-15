import { Effect, Schema } from "effect";
import { TaggedError as TaggedFailure } from "effect/Schema";
import type { SavedApiKeyName } from "../../src/lib/saved-api-key-names";
import {
  attemptMainProcessCall as attempt,
  MainProcessCallError,
} from "./integrated-server-process";

/** Operating system encryption, such as Electron's safeStorage. */
export interface SecretCipher {
  available: () => Promise<boolean>;
  secureBackend?: () => boolean;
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

const available = (cipher: SecretCipher) =>
  attempt(() => cipher.available()).pipe(
    Effect.map((ready) => ready && (cipher.secureBackend?.() ?? true)),
  );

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

  /**
   * Reads and decrypts a value. Values the cipher cannot read give null. A
   * failure of the availability check fails with the cipher's error as the
   * cause.
   */
  get(
    name: SavedApiKeyName,
  ): Effect.Effect<string | null, MainProcessCallError> {
    const { cipher, backend } = this;
    const set = (value: string) => this.set(name, value);
    return Effect.gen(function* () {
      const stored = backend.get(name);
      if (stored === undefined || !(yield* available(cipher))) return null;
      return yield* Effect.gen(function* () {
        const { result, shouldReEncrypt } = yield* Effect.tryPromise({
          try: () => cipher.decrypt(Buffer.from(stored, "base64")),
          catch: (cause) =>
            MainProcessCallError.make({ cause: classifyDecryptError(cause) }),
        });
        if (shouldReEncrypt) yield* set(result);
        return result;
      }).pipe(
        // A changed OS keyring cannot decrypt old values. Drop the stale copy,
        // but keep values that a temporary failure could not read.
        Effect.catch((error) =>
          Effect.sync(() => {
            if (Schema.is(UndecryptableSecretError)(error.cause))
              backend.delete(name);
            return null;
          }),
        ),
      );
    });
  }

  /** Encrypts and stores a value. Gives false without OS encryption. */
  set(
    name: SavedApiKeyName,
    value: string,
  ): Effect.Effect<boolean, MainProcessCallError> {
    const { cipher, backend } = this;
    return Effect.gen(function* () {
      if (!(yield* available(cipher))) return false;
      const encrypted = yield* attempt(() => cipher.encrypt(value));
      backend.set(name, encrypted.toString("base64"));
      return true;
    });
  }

  delete(name: SavedApiKeyName): void {
    this.backend.delete(name);
  }
}
