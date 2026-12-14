import assert from "node:assert/strict";
import { test } from "node:test";
import { Effect } from "effect";
import {
  forgetApiKey,
  getSavedApiKey,
  hasSavedApiKey,
  saveApiKey,
} from "./saved-api-keys.ts";

async function withStorage(storage: Storage | null, run: () => Promise<void>) {
  const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    get: () => {
      if (storage === null) throw new Error("Storage is blocked");
      return storage;
    },
  });
  try {
    await run();
  } finally {
    if (original) Object.defineProperty(globalThis, "localStorage", original);
    else Reflect.deleteProperty(globalThis, "localStorage");
  }
}

/** A desktop bridge with a keyring, or with none when `keyring` is null. */
async function withDesktop(
  keyring: Map<string, string> | null,
  run: () => Promise<void>,
) {
  Object.defineProperty(globalThis, "soulfireElectron", {
    configurable: true,
    value: {
      secrets: {
        get: async (name: string) => keyring?.get(name) ?? null,
        set: async (name: string, value: string) => {
          if (keyring === null) return false;
          keyring.set(name, value);
          return true;
        },
        delete: async (name: string) => {
          keyring?.delete(name);
        },
      },
    },
  });
  try {
    await run();
  } finally {
    Reflect.deleteProperty(globalThis, "soulfireElectron");
  }
}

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

test("keys are saved per provider under stable names", async () => {
  const storage = memoryStorage();
  await withStorage(storage, async () => {
    assert.equal(
      await Effect.runPromise(saveApiKey("webshare", "  token-1 \n")),
      true,
    );
    await Effect.runPromise(saveApiKey("alts-fast", "amc_live_key"));
    assert.equal(
      await Effect.runPromise(getSavedApiKey("webshare")),
      "token-1",
    );
    assert.equal(storage.getItem("webshare-api-key"), "token-1");
    // AltsMC keys saved by earlier versions stay readable.
    assert.equal(storage.getItem("altsmc-api-key"), "amc_live_key");
    await Effect.runPromise(forgetApiKey("webshare"));
    assert.equal(await Effect.runPromise(getSavedApiKey("webshare")), "");
    assert.equal(
      await Effect.runPromise(getSavedApiKey("alts-fast")),
      "amc_live_key",
    );
    await Effect.runPromise(saveApiKey("localts", "local-key"));
    await Effect.runPromise(saveApiKey("fernan", "fernan-key"));
    assert.equal(storage.getItem("localts-api-key"), "local-key");
    assert.equal(storage.getItem("fernan-api-key"), "fernan-key");
  });
});

test("blocked storage never breaks a connection", async () => {
  await withStorage(null, async () => {
    assert.equal(await Effect.runPromise(getSavedApiKey("webshare")), "");
    assert.equal(
      await Effect.runPromise(saveApiKey("webshare", "token")),
      false,
    );
    await Effect.runPromise(forgetApiKey("webshare"));
  });
});

test("the desktop app keeps keys in its keyring, not in localStorage", async () => {
  const storage = memoryStorage();
  const keyring = new Map<string, string>();
  await withStorage(storage, async () => {
    await withDesktop(keyring, async () => {
      assert.equal(
        await Effect.runPromise(saveApiKey("nicealts", " nice-key ")),
        true,
      );
      assert.equal(keyring.get("nicealts-api-key"), "nice-key");
      assert.equal(storage.getItem("nicealts-api-key"), null);
      assert.equal(
        await Effect.runPromise(getSavedApiKey("nicealts")),
        "nice-key",
      );
      await Effect.runPromise(forgetApiKey("nicealts"));
      assert.equal(keyring.size, 0);
      assert.equal(await Effect.runPromise(getSavedApiKey("nicealts")), "");
    });
  });
});

test("plain-text keys from older versions move into the keyring", async () => {
  const storage = memoryStorage();
  storage.setItem("nicealts-api-key", "old-key");
  const keyring = new Map<string, string>();
  await withStorage(storage, async () => {
    await withDesktop(keyring, async () => {
      assert.equal(
        await Effect.runPromise(getSavedApiKey("nicealts")),
        "old-key",
      );
      assert.equal(keyring.get("nicealts-api-key"), "old-key");
      assert.equal(storage.getItem("nicealts-api-key"), null);
    });
  });
});

test("a desktop without a keyring keeps keys in localStorage", async () => {
  const storage = memoryStorage();
  storage.setItem("webshare-api-key", "old-key");
  await withStorage(storage, async () => {
    await withDesktop(null, async () => {
      assert.equal(
        await Effect.runPromise(getSavedApiKey("webshare")),
        "old-key",
      );
      assert.equal(storage.getItem("webshare-api-key"), "old-key");
      assert.equal(
        await Effect.runPromise(saveApiKey("alts-fast", "amc_key")),
        true,
      );
      assert.equal(storage.getItem("altsmc-api-key"), "amc_key");
    });
  });
});

test("a failing keyring falls back to localStorage", async () => {
  const storage = memoryStorage();
  Object.defineProperty(globalThis, "soulfireElectron", {
    configurable: true,
    value: {
      secrets: {
        get: async () => {
          throw new Error("Keyring locked");
        },
        set: async () => {
          throw new Error("Keyring locked");
        },
        delete: async () => {
          throw new Error("Keyring locked");
        },
      },
    },
  });
  try {
    await withStorage(storage, async () => {
      assert.equal(
        await Effect.runPromise(saveApiKey("fernan", "fernan-key")),
        true,
      );
      assert.equal(storage.getItem("fernan-api-key"), "fernan-key");
      assert.equal(
        await Effect.runPromise(getSavedApiKey("fernan")),
        "fernan-key",
      );
      await Effect.runPromise(forgetApiKey("fernan"));
      assert.equal(storage.getItem("fernan-api-key"), null);
    });
  } finally {
    Reflect.deleteProperty(globalThis, "soulfireElectron");
  }
});

test("only listed providers save keys", () => {
  assert.equal(hasSavedApiKey("webshare"), true);
  assert.equal(hasSavedApiKey("alts-fast"), true);
  assert.equal(hasSavedApiKey("ravealts"), false);
  assert.equal(hasSavedApiKey("proxyscrape"), false);
  assert.equal(hasSavedApiKey("toString"), false);
});
