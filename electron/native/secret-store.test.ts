import assert from "node:assert/strict";
import { test } from "node:test";
import type { SavedApiKeyName } from "../../src/lib/saved-api-key-names";
import { type SecretCipher, SecretStore } from "./secret-store";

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
      if (encrypted.toString() === "stale") throw new Error("Wrong key");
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
  assert.equal(await store.set("nicealts-api-key", "secret-key"), true);
  const stored = values.get("nicealts-api-key") ?? "";
  assert.ok(!Buffer.from(stored, "base64").toString().includes("secret-key"));
  assert.equal(await store.get("nicealts-api-key"), "secret-key");
  assert.equal(await store.get("webshare-api-key"), null);
  store.delete("nicealts-api-key");
  assert.equal(await store.get("nicealts-api-key"), null);
});

test("nothing is stored without operating system encryption", async () => {
  const { values, backend } = memoryBackend();
  const store = new SecretStore(
    fakeCipher({ available: false }).cipher,
    backend,
  );
  assert.equal(await store.set("altsmc-api-key", "key"), false);
  assert.equal(values.size, 0);
});

test("unreadable values are dropped and rotated keys re-encrypted", async () => {
  const { values, backend } = memoryBackend();
  values.set("webshare-api-key", Buffer.from("stale").toString("base64"));
  const rotating = fakeCipher({ rotate: true });
  const store = new SecretStore(rotating.cipher, backend);
  assert.equal(await store.get("webshare-api-key"), null);
  assert.equal(values.has("webshare-api-key"), false);
  await store.set("ravealts-api-key", "key");
  assert.equal(await store.get("ravealts-api-key"), "key");
  assert.equal(rotating.encryptions(), 2);
});
