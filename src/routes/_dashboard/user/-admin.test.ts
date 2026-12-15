import { expect, mock } from "bun:test";
import { QueryClient } from "@tanstack/react-query";
import { Effect } from "effect";
import { queryKeys } from "@/lib/query-keys.ts";
import { effectTest, runTestPromise } from "@/tests/effect-test";

// i18n.ts and posthog.ts need Vite build-time globals. These match the mocks
// in the other tests, because bun keeps module mocks for the whole process.
void mock.module("@/lib/i18n.ts", () => ({
  default: { t: (key: string) => key },
}));
void mock.module("@/lib/posthog.ts", () => ({
  analyticsConsent: { resetIdentity: () => undefined },
  captureEvent: () => undefined,
  reportBotStart: () => undefined,
  isPostHogConfigured: false,
}));

const { Route } = await import("./admin.tsx");

// The route reads demo mode from the browser to build its transport.
const demoBrowser = {
  document: { location: { hostname: "localhost" } },
  localStorage: {
    getItem: (key: string) => (key === "demo-mode" ? "true" : null),
  },
};

effectTest(
  "an aborted admin load leaves the server info fetch to the next load",
  () =>
    Effect.acquireUseRelease(
      Effect.sync(() => {
        const previous = {
          document: globalThis.document,
          localStorage: globalThis.localStorage,
        };
        Object.assign(globalThis, demoBrowser);
        return previous;
      }),
      expectServerInfoSurvivesAbort,
      (previous) =>
        Effect.sync(() => {
          Object.assign(globalThis, previous);
        }),
    ),
);

function expectServerInfoSurvivesAbort() {
  const queryClient = new QueryClient();
  // A navigation that supersedes the first one still waits on this fetch,
  // as the admin settings loader does. The response arrives after the abort.
  const serverInfo = queryClient.ensureQueryData({
    queryKey: queryKeys.serverInfo(),
    queryFn: () => runTestPromise(Effect.succeed("server info")),
  });

  const abortController = new AbortController();
  // The router passes more context, but the admin route only reads these.
  Reflect.apply(Route.options.beforeLoad ?? (() => undefined), undefined, [
    { abortController, context: { queryClient } },
  ]);
  // The router aborts a match's load when a newer navigation starts.
  abortController.abort();

  return Effect.gen(function* () {
    const info = yield* Effect.promise(() => serverInfo);
    expect(info).toBe("server info");
  });
}
