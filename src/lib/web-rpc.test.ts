import { onTestFinished, afterAll, expect, mock, test } from "bun:test";

import { Effect, Record as Rec, Result } from "effect";
import { ExternalCallError } from "@/lib/external-call.ts";
import { stringifyJson } from "@/lib/json.ts";
import { effectTest } from "@/tests/effect-test";

const values = new Map<string, string>();
const storage: Storage = {
  get length() {
    return values.size;
  },
  key: (index) => Array.from(values.keys())[index] ?? null,
  getItem: (key) => values.get(key) ?? null,
  setItem: (key, value) => {
    values.set(key, value);
  },
  removeItem: (key) => {
    values.delete(key);
  },
  clear: () => {
    values.clear();
  },
};
const originalGlobals = {
  localStorage: Object.getOwnPropertyDescriptor(globalThis, "localStorage"),
  window: Object.getOwnPropertyDescriptor(globalThis, "window"),
  document: Object.getOwnPropertyDescriptor(globalThis, "document"),
};
Object.assign(globalThis, {
  localStorage: storage,
  window: Object.assign(new EventTarget(), { localStorage: storage }),
  document: { location: { hostname: "localhost" } },
});
// Other test files share this process, so put the real globals back.
afterAll(() => {
  for (const [name, descriptor] of Rec.toEntries(originalGlobals)) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else Reflect.deleteProperty(globalThis, name);
  }
});

// i18n.ts and posthog.ts need Vite build-time globals, so no other bun test
// can load them. Mocking them here cannot change another file's results.
// Do not mock shared modules such as desktop.ts: bun keeps module mocks for
// the whole test process.
void mock.module("@/lib/i18n.ts", () => ({
  default: { t: (key: string) => key },
}));
void mock.module("@/lib/posthog.ts", () => ({
  analyticsConsent: { resetIdentity: () => undefined },
  captureEvent: () => undefined,
  reportBotStart: () => undefined,
  isPostHogConfigured: false,
}));

const { subscribeToQuerySession } = await import("./query-session.ts");
const {
  createTransport,
  disconnectSession,
  isAuthenticated,
  povInputUrl,
  logOut,
  setAuthentication,
  startImpersonation,
  stopImpersonation,
} = await import("./web-rpc.ts");

test("log out removes every stored token, including an old login form draft", () => {
  setAuthentication("dedicated", "https://example.com", "session-token");
  storage.setItem("form-server-token", "draft-token");
  storage.setItem("server-webdav-token", "legacy-token");
  storage.setItem("form-mobile-integrated-server-token", "legacy-token");
  storage.setItem("form-server-address", "https://example.com");
  storage.setItem("sf-command-history", stringifyJson(["op secret"]));
  storage.setItem(
    "sf-command-history:user-id@https://example.com",
    stringifyJson(["op secret"]),
  );

  logOut();

  for (const key of [
    "server-token",
    "form-server-token",
    "server-webdav-token",
    "form-mobile-integrated-server-token",
    "sf-command-history",
    "sf-command-history:user-id@https://example.com",
  ]) {
    expect(storage.getItem(key)).toBeNull();
  }
  // The address is not a secret, so the form keeps it for the next login.
  expect(storage.getItem("form-server-address")).toBe("https://example.com");
});

test("sign-in removes a token draft that older versions saved", () => {
  storage.setItem("form-server-token", "draft-token");

  setAuthentication("dedicated", "https://example.com", "session-token");

  expect(storage.getItem("form-server-token")).toBeNull();
  expect(storage.getItem("server-token")).toBe("session-token");
});

effectTest(
  "disconnecting signs out even when the local server does not stop",
  () =>
    Effect.gen(function* () {
      const failure = new Error("kill failed");
      setAuthentication("integrated", "http://127.0.0.1:38765", "local-token");

      const result = yield* disconnectSession(
        Effect.fail(
          ExternalCallError.make({ message: "kill failed", cause: failure }),
        ),
      );

      expect(result.stopError?.cause).toBe(failure);
      expect(storage.getItem("server-type")).toBeNull();
      expect(storage.getItem("server-token")).toBeNull();
    }),
  // The test console keeps the logged failure out of the test output.
  { testServices: true },
);

effectTest("disconnecting reports no error when the local server stops", () =>
  Effect.gen(function* () {
    setAuthentication("integrated", "http://127.0.0.1:38765", "local-token");

    const result = yield* disconnectSession(Effect.void);
    expect(result).toEqual({
      stopError: null,
    });
    expect(storage.getItem("server-type")).toBeNull();
  }),
);

test("polling reuses the session transport until the credentials change", () => {
  setAuthentication("dedicated", "https://example.com", "session-token");
  const first = createTransport();
  expect(createTransport()).toBe(first);

  startImpersonation("impersonation-token");
  const impersonated = createTransport();
  expect(impersonated).not.toBe(first);
  expect(createTransport()).toBe(impersonated);

  stopImpersonation();
  setAuthentication("dedicated", "https://other.example.com", "session-token");
  expect(createTransport()).not.toBe(first);
  logOut();
});

test("session subscribers see sign-out only after the credentials are gone", () => {
  setAuthentication("dedicated", "https://example.com", "session-token");
  const seen: boolean[] = [];
  const unsubscribe = subscribeToQuerySession(() => {
    seen.push(isAuthenticated());
  });
  onTestFinished(() => {
    unsubscribe();
  });
  startImpersonation("impersonation-token");
  logOut();
  // Signing out twice changes nothing, so it does not notify again.
  logOut();

  expect(seen).toEqual([true, false]);
  // The dashboard unmounts on this signal, so nothing can still build a transport.
  expect(() => createTransport()).toThrow();
});

test("POV input requires a valid server address and preserves the server path", () => {
  const prior = storage.getItem("server-address");
  onTestFinished(() => {
    if (prior === null) storage.removeItem("server-address");
    else storage.setItem("server-address", prior);
  });
  storage.removeItem("server-address");
  expect(Result.isFailure(povInputUrl())).toBe(true);
  storage.setItem("server-address", "bad address");
  expect(Result.isFailure(povInputUrl())).toBe(true);
  storage.setItem("server-address", "https://example.test/base/");
  expect(povInputUrl()).toEqual(
    Result.succeed("wss://example.test/base/pov/input"),
  );
});
