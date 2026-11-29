import { expect, test } from "bun:test";
import { resolveWelcomeVariant, WELCOME_FLAG } from "./welcome-experiment";

function client(options: {
  value?: string | boolean;
  loadsLater?: string | boolean;
  loaded?: boolean;
}) {
  let value = options.value;
  const listeners: (() => void)[] = [];
  const requested: string[] = [];
  return {
    requested,
    getFeatureFlag: (key: string) => {
      requested.push(key);
      return value;
    },
    onFeatureFlags: (callback: () => void) => {
      if (options.loaded) {
        callback();
      } else {
        listeners.push(callback);
        if (options.loadsLater !== undefined) {
          setTimeout(() => {
            value = options.loadsLater;
            for (const listener of listeners) listener();
          }, 5);
        }
      }
      return () => {
        listeners.length = 0;
      };
    },
  };
}

test("only the control variant keeps the launcher", async () => {
  expect(await resolveWelcomeVariant(client({ value: "control" }))).toBe(
    "launcher",
  );
  expect(await resolveWelcomeVariant(client({ value: "test" }))).toBe(
    "welcome",
  );
});

test("the flag is read by its key, which records the exposure", async () => {
  const fake = client({ value: "test" });
  await resolveWelcomeVariant(fake);
  expect(fake.requested).toEqual([WELCOME_FLAG]);
});

test("flags that load after startup still decide", async () => {
  expect(
    await resolveWelcomeVariant(client({ loadsLater: "control" }), 1000),
  ).toBe("launcher");
});

test("missing analytics or slow flags fall back to the welcome page", async () => {
  expect(await resolveWelcomeVariant(null)).toBe("welcome");
  expect(await resolveWelcomeVariant(client({}), 10)).toBe("welcome");
  // Loaded flags without this one, as with rejected cookies.
  expect(await resolveWelcomeVariant(client({ loaded: true }), 1000)).toBe(
    "welcome",
  );
});
