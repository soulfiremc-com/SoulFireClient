import { expect, mock, test } from "bun:test";
import { QueryClient } from "@tanstack/react-query";
import { queryKeys } from "@/lib/query-keys.ts";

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

test("an aborted admin load leaves the server info fetch to the next load", async () => {
  const previous = {
    document: globalThis.document,
    localStorage: globalThis.localStorage,
  };
  Object.assign(globalThis, demoBrowser);
  try {
    await expectServerInfoSurvivesAbort();
  } finally {
    Object.assign(globalThis, previous);
  }
});

async function expectServerInfoSurvivesAbort() {
  const queryClient = new QueryClient();
  // A navigation that supersedes the first one still waits on this fetch,
  // as the admin settings loader does. The response arrives after the abort.
  const serverInfo = queryClient.ensureQueryData({
    queryKey: queryKeys.serverInfo(),
    queryFn: () => Promise.resolve().then(() => "server info"),
  });

  const abortController = new AbortController();
  // The router passes more context, but the admin route only reads these.
  Reflect.apply(Route.options.beforeLoad ?? (() => undefined), undefined, [
    { abortController, context: { queryClient } },
  ]);
  // The router aborts a match's load when a newer navigation starts.
  abortController.abort();

  expect(await serverInfo).toBe("server info");
}
