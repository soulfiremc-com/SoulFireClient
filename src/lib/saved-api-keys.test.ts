import assert from "node:assert/strict";
import { test } from "node:test";
import { Effect } from "effect";
import { effectTest, runTestPromise } from "@/tests/effect-test";
import {
  forgetApiKey,
  getSavedApiKey,
  hasSavedApiKey,
  saveApiKey,
} from "./saved-api-keys.ts";

/** Replaces `localStorage` until the test ends. A null storage throws on access. */
function useStorage(storage: Storage | null) {
  return Effect.acquireRelease(
    Effect.sync(() => {
      const original = Object.getOwnPropertyDescriptor(
        globalThis,
        "localStorage",
      );
      Object.defineProperty(globalThis, "localStorage", {
        configurable: true,
        get: () => {
          if (storage === null) {
            // oxlint-disable-next-line effect-native/no-throw -- Simulate a synchronous browser storage exception in the fallback test.
            throw new Error("Storage is blocked");
          }
          return storage;
        },
      });
      return original;
    }),
    (original) =>
      Effect.sync(() => {
        if (original)
          Object.defineProperty(globalThis, "localStorage", original);
        else Reflect.deleteProperty(globalThis, "localStorage");
      }),
  );
}

/** Installs a desktop bridge with these secrets until the test ends. */
function useSecrets(secrets: object) {
  return Effect.acquireRelease(
    Effect.sync(() => {
      Object.defineProperty(globalThis, "soulfireElectron", {
        configurable: true,
        value: { secrets },
      });
    }),
    () =>
      Effect.sync(() => {
        Reflect.deleteProperty(globalThis, "soulfireElectron");
      }),
  );
}

/** A desktop bridge with a keyring, or with none when `keyring` is null. */
function useDesktop(keyring: Map<string, string> | null) {
  return useSecrets({
    get: (name: string) =>
      runTestPromise(Effect.sync(() => keyring?.get(name) ?? null)),
    set: (name: string, value: string) =>
      runTestPromise(
        Effect.sync(() => {
          if (keyring === null) return false;
          keyring.set(name, value);
          return true;
        }),
      ),
    delete: (name: string) =>
      runTestPromise(
        Effect.sync(() => {
          keyring?.delete(name);
        }),
      ),
  });
}

/** A keyring call that fails because the keyring is locked. */
const locked = () => runTestPromise(Effect.die(new Error("Keyring locked")));

type Provider = Parameters<typeof getSavedApiKey>[0];

const expectSavedKey = (provider: Provider, expected: string) =>
  Effect.gen(function* () {
    const key = yield* getSavedApiKey(provider);
    assert.equal(key, expected);
  });

const expectSave = (provider: Provider, key: string, expected: boolean) =>
  Effect.gen(function* () {
    const saved = yield* saveApiKey(provider, key);
    assert.equal(saved, expected);
  });

function memoryStorage(): Storage {
  const values = new Map<string, string>();
  return {
    get length() {
      return values.size;
    },
    clear: () => {
      values.clear();
    },
    getItem: (key) => values.get(key) ?? null,
    key: (index) => [...values.keys()][index] ?? null,
    removeItem: (key) => {
      values.delete(key);
    },
    setItem: (key, value) => {
      values.set(key, value);
    },
  };
}

effectTest("keys are saved per provider under stable names", () =>
  Effect.gen(function* () {
    const storage = memoryStorage();
    yield* useStorage(storage);
    yield* expectSave("webshare", "  token-1 \n", true);
    yield* saveApiKey("alts-fast", "amc_live_key");
    yield* expectSavedKey("webshare", "token-1");
    assert.equal(storage.getItem("webshare-api-key"), "token-1");
    // AltsMC keys saved by earlier versions stay readable.
    assert.equal(storage.getItem("altsmc-api-key"), "amc_live_key");
    yield* forgetApiKey("webshare");
    yield* expectSavedKey("webshare", "");
    yield* expectSavedKey("alts-fast", "amc_live_key");
    yield* saveApiKey("localts", "local-key");
    yield* saveApiKey("fernan", "fernan-key");
    assert.equal(storage.getItem("localts-api-key"), "local-key");
    assert.equal(storage.getItem("fernan-api-key"), "fernan-key");
  }),
);

effectTest("blocked storage never breaks a connection", () =>
  Effect.gen(function* () {
    yield* useStorage(null);
    yield* expectSavedKey("webshare", "");
    yield* expectSave("webshare", "token", false);
    yield* forgetApiKey("webshare");
  }),
);

effectTest(
  "the desktop app keeps keys in its keyring, not in localStorage",
  () =>
    Effect.gen(function* () {
      const storage = memoryStorage();
      const keyring = new Map<string, string>();
      yield* useStorage(storage);
      yield* useDesktop(keyring);
      yield* expectSave("nicealts", " nice-key ", true);
      assert.equal(keyring.get("nicealts-api-key"), "nice-key");
      assert.equal(storage.getItem("nicealts-api-key"), null);
      yield* expectSavedKey("nicealts", "nice-key");
      yield* forgetApiKey("nicealts");
      assert.equal(keyring.size, 0);
      yield* expectSavedKey("nicealts", "");
    }),
);

effectTest("plain-text keys from older versions move into the keyring", () =>
  Effect.gen(function* () {
    const storage = memoryStorage();
    storage.setItem("nicealts-api-key", "old-key");
    const keyring = new Map<string, string>();
    yield* useStorage(storage);
    yield* useDesktop(keyring);
    yield* expectSavedKey("nicealts", "old-key");
    assert.equal(keyring.get("nicealts-api-key"), "old-key");
    assert.equal(storage.getItem("nicealts-api-key"), null);
  }),
);

effectTest("a desktop without a keyring keeps keys in localStorage", () =>
  Effect.gen(function* () {
    const storage = memoryStorage();
    storage.setItem("webshare-api-key", "old-key");
    yield* useStorage(storage);
    yield* useDesktop(null);
    yield* expectSavedKey("webshare", "old-key");
    assert.equal(storage.getItem("webshare-api-key"), "old-key");
    yield* expectSave("alts-fast", "amc_key", true);
    assert.equal(storage.getItem("altsmc-api-key"), "amc_key");
  }),
);

effectTest("a failing keyring falls back to localStorage", () =>
  Effect.gen(function* () {
    const storage = memoryStorage();
    yield* useSecrets({ get: locked, set: locked, delete: locked });
    yield* useStorage(storage);
    yield* expectSave("fernan", "fernan-key", true);
    assert.equal(storage.getItem("fernan-api-key"), "fernan-key");
    yield* expectSavedKey("fernan", "fernan-key");
    yield* forgetApiKey("fernan");
    assert.equal(storage.getItem("fernan-api-key"), null);
  }),
);

test("only listed providers save keys", () => {
  assert.equal(hasSavedApiKey("webshare"), true);
  assert.equal(hasSavedApiKey("alts-fast"), true);
  assert.equal(hasSavedApiKey("ravealts"), false);
  assert.equal(hasSavedApiKey("proxyscrape"), false);
  assert.equal(hasSavedApiKey("toString"), false);
});
