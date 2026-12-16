import assert from "node:assert/strict";
import { test } from "node:test";
import { Effect, Schema } from "effect";
import { FixtureError, effectTest, runTestPromise } from "@/tests/effect-test";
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
    available: () => runTestPromise(Effect.succeed(options.available ?? true)),
    encrypt: (plainText) =>
      runTestPromise(
        Effect.sync(() => {
          encryptions += 1;
          return flip(Buffer.from(plainText));
        }),
      ),
    decrypt: (encrypted) =>
      runTestPromise(
        Effect.gen(function* () {
          if (encrypted.toString() === "stale")
            return yield* UndecryptableSecretError.make({
              message: "Wrong key",
            });
          if (encrypted.toString() === "locked")
            return yield* FixtureError.make({ message: "Keyring is locked" });
          return {
            result: flip(encrypted).toString(),
            shouldReEncrypt: options.rotate ?? false,
          };
        }),
      ),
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

effectTest("keys are stored encrypted and read back", () =>
  Effect.gen(function* () {
    const { values, backend } = memoryBackend();
    const store = new SecretStore(fakeCipher().cipher, backend);
    const saved = yield* store.set("nicealts-api-key", "secret-key");
    assert.equal(saved, true);
    const stored = values.get("nicealts-api-key") ?? "";
    assert.ok(!Buffer.from(stored, "base64").toString().includes("secret-key"));
    const readBack = yield* store.get("nicealts-api-key");
    assert.equal(readBack, "secret-key");
    const missing = yield* store.get("webshare-api-key");
    assert.equal(missing, null);
    store.delete("nicealts-api-key");
    const deleted = yield* store.get("nicealts-api-key");
    assert.equal(deleted, null);
  }),
);

effectTest("nothing is stored without operating system encryption", () =>
  Effect.gen(function* () {
    const { values, backend } = memoryBackend();
    const store = new SecretStore(
      fakeCipher({ available: false }).cipher,
      backend,
    );
    const saved = yield* store.set("altsmc-api-key", "key");
    assert.equal(saved, false);
    assert.equal(values.size, 0);
  }),
);

effectTest("a plaintext backend cannot read or overwrite a stored key", () =>
  Effect.gen(function* () {
    const { values, backend } = memoryBackend();
    const store = new SecretStore(
      { ...fakeCipher().cipher, secureBackend: () => false },
      backend,
    );
    values.set("webshare-api-key", "stored");
    const loaded = yield* store.get("webshare-api-key");
    const saved = yield* store.set("webshare-api-key", "new");
    assert.equal(loaded, null);
    assert.equal(saved, false);
    assert.equal(values.get("webshare-api-key"), "stored");
  }),
);

effectTest("unreadable values are dropped and rotated keys re-encrypted", () =>
  Effect.gen(function* () {
    const { values, backend } = memoryBackend();
    values.set("webshare-api-key", Buffer.from("stale").toString("base64"));
    const rotating = fakeCipher({ rotate: true });
    const store = new SecretStore(rotating.cipher, backend);
    const dropped = yield* store.get("webshare-api-key");
    assert.equal(dropped, null);
    assert.equal(values.has("webshare-api-key"), false);
    yield* store.set("altsmc-api-key", "key");
    const rotated = yield* store.get("altsmc-api-key");
    assert.equal(rotated, "key");
    assert.equal(rotating.encryptions(), 2);
  }),
);

effectTest("values that fail to decrypt for another reason are kept", () =>
  Effect.gen(function* () {
    const { values, backend } = memoryBackend();
    values.set("webshare-api-key", Buffer.from("locked").toString("base64"));
    const store = new SecretStore(fakeCipher().cipher, backend);
    const locked = yield* store.get("webshare-api-key");
    assert.equal(locked, null);
    assert.equal(values.has("webshare-api-key"), true);
  }),
);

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
