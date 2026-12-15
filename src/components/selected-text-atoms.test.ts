import { expect, mock } from "bun:test";
import { Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { AtomRegistry } from "effect/reactivity";
import { effectTest, runTestPromise } from "@/tests/effect-test";
import { deferred } from "@/tests/deferred";

// i18n.ts and posthog.ts need Vite build-time globals. This matches the mocks
// in web-rpc.test.ts, because bun keeps module mocks for the whole process.
void mock.module("@/lib/i18n.ts", () => ({
  default: { t: (key: string) => key },
}));
void mock.module("@/lib/posthog.ts", () => ({
  analyticsConsent: { resetIdentity: () => undefined },
  captureEvent: () => undefined,
  reportBotStart: () => undefined,
  isPostHogConfigured: false,
}));

const { httpRuntime } = await import("@/lib/atom-runtime.ts");
const { uploadSelectedTextAtom } = await import("./selected-text-atoms.ts");

const messages = {
  loading: () => "loading",
  success: (url: string) => url,
  error: () => "error",
};

effectTest("a second upload does not cancel the first", () =>
  Effect.gen(function* () {
    let uploads = 0;
    // Both uploads wait here, so the second starts while the first runs.
    const release = deferred();
    const fetch: typeof globalThis.fetch = () =>
      runTestPromise(
        Effect.gen(function* () {
          const id = ++uploads;
          yield* release.await;
          return Response.json({
            success: true,
            id: `log${id}`,
            url: `https://mclo.gs/log${id}`,
            raw: `https://api.mclo.gs/1/raw/log${id}`,
          });
        }),
      );
    const registry = AtomRegistry.make({
      initialValues: [
        [
          httpRuntime.layer,
          Layer.merge(
            FetchHttpClient.layer,
            Layer.succeed(FetchHttpClient.Fetch, fetch),
          ),
        ],
      ],
    });
    const copied: string[] = [];
    const upload = (text: string) => {
      registry.set(uploadSelectedTextAtom, {
        text,
        copy: (url) => {
          copied.push(url);
        },
        messages,
      });
    };

    upload("first selection");
    upload("second selection");
    yield* Effect.sleep("10 millis").pipe(
      Effect.repeat({ while: () => uploads < 2 }),
      Effect.timeoutOption("2 seconds"),
    );
    release.resolve();
    // Wait for both uploads, but not forever if the second cancels the first.
    yield* Effect.sleep("10 millis").pipe(
      Effect.repeat({ while: () => copied.length < 2 }),
      Effect.timeoutOption("2 seconds"),
    );

    expect(copied.toSorted()).toEqual([
      "https://mclo.gs/log1",
      "https://mclo.gs/log2",
    ]);
  }),
);
