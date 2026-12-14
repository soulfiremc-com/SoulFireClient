import assert from "node:assert/strict";
import { test } from "node:test";
import { Effect, Schema } from "effect";
import type { SavedApiKeyName } from "../../src/lib/saved-api-key-names";
import {
  classifyDecryptError,
  type SecretCipher,
  SecretStore,
  UndecryptableSecretError,
} from "./secret-store";

// Flips the bits of every byte, so stored values never contain the plain key.
const flip = (bytes: Buffer) => Buffer.from(bytes.map((byte) => byte ^ 0xff));

function fakeCipher(options: { available?: boolean; rotate?: boolean } = {}) {
  let encryptions = 0;
  const cipher: SecretCipher = {
    available: async () => options.available ?? true,
    encrypt: async (plainText) => {
      encryptions += 1;
      return flip(Buffer.from(plainText));
    },
    decrypt: async (encrypted) => {
      if (encrypted.toString() === "stale")
        throw UndecryptableSecretError.make({ message: "Wrong key" });
      if (encrypted.toString() === "locked")
        throw new Error("Keyring is locked");
      return {
        result: flip(encrypted).toString(),
        shouldReEncrypt: options.rotate ?? false,
      };
    },
  };
  return { cipher, encryptions: () => encryptions };
}

function memoryBackend() {
  const values = new Map<SavedApiKeyName, string>();
  return {
    values,
    backend: {
      get: (name: SavedApiKeyName) => values.get(name),
      set: (name: SavedApiKeyName, value: string) => {
        values.set(name, value);
      },
      delete: (name: SavedApiKeyName) => {
        values.delete(name);
      },
    },
  };
}

test("keys are stored encrypted and read back", async () => {
  const { values, backend } = memoryBackend();
  const store = new SecretStore(fakeCipher().cipher, backend);
  assert.equal(
    await Effect.runPromise(store.set("nicealts-api-key", "secret-key")),
    true,
  );
  const stored = values.get("nicealts-api-key") ?? "";
  assert.ok(!Buffer.from(stored, "base64").toString().includes("secret-key"));
  assert.equal(
    await Effect.runPromise(store.get("nicealts-api-key")),
    "secret-key",
  );
  assert.equal(await Effect.runPromise(store.get("webshare-api-key")), null);
  store.delete("nicealts-api-key");
  assert.equal(await Effect.runPromise(store.get("nicealts-api-key")), null);
});

test("nothing is stored without operating system encryption", async () => {
  const { values, backend } = memoryBackend();
  const store = new SecretStore(
    fakeCipher({ available: false }).cipher,
    backend,
  );
  assert.equal(
    await Effect.runPromise(store.set("altsmc-api-key", "key")),
    false,
  );
  assert.equal(values.size, 0);
});

test("unreadable values are dropped and rotated keys re-encrypted", async () => {
  const { values, backend } = memoryBackend();
  values.set("webshare-api-key", Buffer.from("stale").toString("base64"));
  const rotating = fakeCipher({ rotate: true });
  const store = new SecretStore(rotating.cipher, backend);
  assert.equal(await Effect.runPromise(store.get("webshare-api-key")), null);
  assert.equal(values.has("webshare-api-key"), false);
  await Effect.runPromise(store.set("altsmc-api-key", "key"));
  assert.equal(await Effect.runPromise(store.get("altsmc-api-key")), "key");
  assert.equal(rotating.encryptions(), 2);
});

test("values that fail to decrypt for another reason are kept", async () => {
  const { values, backend } = memoryBackend();
  values.set("webshare-api-key", Buffer.from("locked").toString("base64"));
  const store = new SecretStore(fakeCipher().cipher, backend);
  assert.equal(await Effect.runPromise(store.get("webshare-api-key")), null);
  assert.equal(values.has("webshare-api-key"), true);
});

test("only Electron's ciphertext error means a value is lost", () => {
  assert.ok(
    Schema.is(UndecryptableSecretError)(
      classifyDecryptError(
        new Error(
          "Error while decrypting the ciphertext provided to safeStorage.decryptStringAsync.",
        ),
      ),
    ),
  );
  for (const error of [
    new Error(
      "safeStorage.decryptStringAsync is temporarily unavailable. Please try again.",
    ),
    "unexpected",
  ])
    assert.ok(
      !Schema.is(UndecryptableSecretError)(classifyDecryptError(error)),
    );
});
