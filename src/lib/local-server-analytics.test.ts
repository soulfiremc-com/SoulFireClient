import { expect, test } from "bun:test";
import { Effect, Fiber } from "effect";
import type { DesktopIntegratedServerLog } from "@/lib/desktop-api";
import {
  createLocalServerStartTracker,
  type LocalServerStartEvent,
  type LocalServerStartProperties,
} from "./local-server-analytics";
import { stringifyJson } from "./json";
import { deferred } from "@/tests/deferred";
import { effectTest } from "@/tests/effect-test";

const context = { jar_source: "official", custom_jvm_args: false } as const;

function setup() {
  let time = 1000;
  const events: [LocalServerStartEvent, LocalServerStartProperties][] = [];
  const tracker = createLocalServerStartTracker({
    capture: (event, properties) => {
      events.push([event, properties]);
    },
    now: () => time,
  });
  return {
    tracker,
    events,
    advance: (ms: number) => {
      time += ms;
    },
  };
}

function diagnostics(
  overrides: Partial<{
    status: "preparing" | "starting" | "running" | "failed";
    processStartedAt: number | null;
    exitCode: number | null;
    error: string | null;
    logs: DesktopIntegratedServerLog[];
  }> = {},
) {
  return {
    status: "failed" as const,
    startedAt: 1000,
    processStartedAt: null,
    exitCode: null,
    error: null,
    logs: [],
    ...overrides,
  };
}

test("a successful start reports its duration and download time", () => {
  const { tracker, events, advance } = setup();
  tracker.begin("manual", context);
  advance(95_000);
  tracker.succeed(diagnostics({ status: "running", processStartedAt: 81_000 }));

  expect(events).toEqual([
    [
      "local_server_start_requested",
      { trigger: "manual", attempt: 1, ...context },
    ],
    [
      "local_server_start_succeeded",
      {
        trigger: "manual",
        attempt: 1,
        ...context,
        duration_ms: 95_000,
        prepare_ms: 80_000,
      },
    ],
  ]);
});

effectTest(
  "a failure reports the stage and category but not the log text",
  () =>
    Effect.gen(function* () {
      const { tracker, events, advance } = setup();
      tracker.begin("manual", context);
      advance(4000);
      yield* Fiber.join(
        tracker.fail(
          diagnostics({
            processStartedAt: 2000,
            exitCode: 1,
            logs: [
              {
                id: 1,
                timestamp: 3000,
                source: "stderr",
                message: "java.lang.OutOfMemoryError: Java heap space",
              },
            ],
          }),
        ),
      );

      const [event, properties] = events[1] ?? [];
      expect(event).toBe("local_server_start_failed");
      expect(properties).toMatchObject({
        stage: "start",
        failure_kind: "out-of-memory",
        exit_code: 1,
        prepare_ms: 1000,
      });
      expect(stringifyJson(properties)).not.toContain("heap");
    }),
);

effectTest(
  "attempts count up while startups keep failing, and reset on success",
  () =>
    Effect.gen(function* () {
      const { tracker, events } = setup();
      tracker.begin("manual", context);
      yield* Fiber.join(
        tracker.fail(
          diagnostics({
            error: "Download failed (HTTP 503) for https://example.com/private",
          }),
        ),
      );
      tracker.begin("retry", context);
      yield* Fiber.join(tracker.fail(diagnostics()));
      tracker.begin("retry", context);
      tracker.succeed();
      tracker.begin("auto", context);

      expect(
        events
          .filter(([event]) => event === "local_server_start_requested")
          .map(([, properties]) => [properties.trigger, properties.attempt]),
      ).toEqual([
        ["manual", 1],
        ["retry", 2],
        ["retry", 3],
        ["auto", 1],
      ]);
      expect(events[1]?.[1].failure_kind).toBe("download");
      expect(events[1]?.[1].http_status).toBe(503);
      expect(stringifyJson(events)).not.toContain("private");
      expect(events[1]?.[1].stage).toBe("prepare");
    }),
);

effectTest("only the first ending of an attempt is reported", () =>
  Effect.gen(function* () {
    const { tracker, events } = setup();
    tracker.begin("manual", context);
    expect(tracker.running).toBe(true);
    tracker.cancel(diagnostics({ status: "preparing" }));
    // The page unloads after a cancel, and a late failure callback can arrive.
    tracker.abandon();
    yield* Fiber.join(tracker.fail());

    expect(tracker.running).toBe(false);
    expect(events.map(([event]) => event)).toEqual([
      "local_server_start_requested",
      "local_server_start_cancelled",
    ]);
  }),
);

test("closing the window during startup reports an abandoned start", () => {
  const { tracker, events, advance } = setup();
  tracker.begin("auto", context);
  advance(200_000);
  tracker.abandon(diagnostics({ status: "preparing" }));

  expect(events[1]).toEqual([
    "local_server_start_abandoned",
    {
      trigger: "auto",
      attempt: 1,
      ...context,
      duration_ms: 200_000,
      stage: "prepare",
    },
  ]);
});

effectTest("a retry during a slow failure report starts a new attempt", () =>
  Effect.gen(function* () {
    const { tracker, events } = setup();
    tracker.begin("manual", context);
    const report = deferred<ReturnType<typeof diagnostics>>();
    const failure = tracker.fail(report.promise);
    tracker.begin("retry", context);
    report.resolve(diagnostics());
    yield* Fiber.join(failure);

    expect(tracker.running).toBe(true);
    expect(
      events.map(([event, properties]) => [event, properties.attempt]),
    ).toEqual([
      ["local_server_start_requested", 1],
      ["local_server_start_requested", 2],
      ["local_server_start_failed", 1],
    ]);
  }),
);
