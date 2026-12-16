import assert from "node:assert/strict";
import { test } from "node:test";
import { recoverPreload } from "./preload-recovery";

function failedChunk(
  message = "Failed to fetch dynamically imported module: https://app.invalid/assets/route.js",
) {
  return Object.assign(new Event("vite:preloadError", { cancelable: true }), {
    payload: new TypeError(message),
  });
}

function tab() {
  const values = new Map<string, string>();
  let reloads = 0;
  return {
    navigator: { onLine: true },
    sessionStorage: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => {
        values.set(key, value);
      },
    },
    location: {
      reload: () => {
        reloads++;
      },
    },
    reloads: () => reloads,
  };
}

test("only the first stale chunk can trigger and suppress a reload in a tab", () => {
  const browser = tab();
  const first = failedChunk();
  const second = failedChunk("Unable to preload CSS for /assets/style.css");
  recoverPreload(first, browser);
  recoverPreload(second, browser);
  assert.equal(first.defaultPrevented, true);
  assert.equal(second.defaultPrevented, false);
  assert.equal(browser.reloads(), 1);
});

test("offline, blocked storage, navigation failures and module defects remain visible", () => {
  const denied = Proxy.revocable({}, {});
  denied.revoke();
  for (const browser of [
    { ...tab(), navigator: { onLine: false } },
    {
      ...tab(),
      get sessionStorage() {
        Reflect.get(denied.proxy, "storage");
        return tab().sessionStorage;
      },
    },
    {
      ...tab(),
      sessionStorage: { ...tab().sessionStorage, setItem: () => undefined },
    },
    {
      ...tab(),
      location: {
        reload: () => {
          Reflect.get(denied.proxy, "reload");
        },
      },
    },
  ]) {
    const event = failedChunk();
    recoverPreload(event, browser);
    assert.equal(event.defaultPrevented, false);
    assert.equal(browser.reloads(), 0);
  }
  const browser = tab();
  const event = failedChunk("Cannot read properties of undefined");
  recoverPreload(event, browser);
  assert.equal(event.defaultPrevented, false);
  assert.equal(browser.reloads(), 0);
});
