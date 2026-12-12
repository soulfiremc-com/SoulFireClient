import assert from "node:assert/strict";
import { test } from "node:test";
import {
  forgetApiKey,
  getSavedApiKey,
  hasSavedApiKey,
  saveApiKey,
} from "./saved-api-keys.ts";

function withStorage(storage: Storage | null, run: () => void) {
  const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    get: () => {
      if (storage === null) throw new Error("Storage is blocked");
      return storage;
    },
  });
  try {
    run();
  } finally {
    if (original) Object.defineProperty(globalThis, "localStorage", original);
    else Reflect.deleteProperty(globalThis, "localStorage");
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

test("keys are saved per provider under stable names", () => {
  const storage = memoryStorage();
  withStorage(storage, () => {
    assert.equal(saveApiKey("webshare", "  token-1 \n"), true);
    saveApiKey("alts-fast", "amc_live_key");
    assert.equal(getSavedApiKey("webshare"), "token-1");
    assert.equal(storage.getItem("webshare-api-key"), "token-1");
    // AltsMC keys saved by earlier versions stay readable.
    assert.equal(storage.getItem("altsmc-api-key"), "amc_live_key");
    forgetApiKey("webshare");
    assert.equal(getSavedApiKey("webshare"), "");
    assert.equal(getSavedApiKey("alts-fast"), "amc_live_key");
  });
});

test("blocked storage never breaks a connection", () => {
  withStorage(null, () => {
    assert.equal(getSavedApiKey("webshare"), "");
    assert.equal(saveApiKey("webshare", "token"), false);
    forgetApiKey("webshare");
  });
});

test("only listed providers save keys", () => {
  assert.equal(hasSavedApiKey("webshare"), true);
  assert.equal(hasSavedApiKey("alts-fast"), true);
  assert.equal(hasSavedApiKey("proxyscrape"), false);
  assert.equal(hasSavedApiKey("toString"), false);
});
