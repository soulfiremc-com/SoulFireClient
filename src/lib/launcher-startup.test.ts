import assert from "node:assert/strict";
import { test } from "node:test";
import {
  diagnoseLauncherFailure,
  launcherFailure,
  launcherHelpUrl,
  getLauncherStartupStage,
} from "./launcher-startup.ts";

const log = (message: string) => ({
  id: 1,
  timestamp: 0,
  source: "stderr" as const,
  message,
});

test("startup waits on preparation until the process exists", () => {
  assert.equal(getLauncherStartupStage(undefined), "prepare");
  assert.equal(
    getLauncherStartupStage({ status: "preparing", processStartedAt: null }),
    "prepare",
  );
});

test("startup moves to starting once the process runs", () => {
  assert.equal(
    getLauncherStartupStage({ status: "starting", processStartedAt: 10 }),
    "start",
  );
});

test("a running process still counts as connecting", () => {
  assert.equal(
    getLauncherStartupStage({ status: "running", processStartedAt: 10 }),
    "connect",
  );
});

test("recognizes actionable startup failures", () => {
  const cases = [
    [
      "Error: Could not bind to port 38765: address already in use",
      "port-in-use",
    ],
    ["java.lang.OutOfMemoryError: Java heap space", "out-of-memory"],
    ["Unrecognized VM option 'UseFoo'", "java"],
    ["Error: Invalid or corrupt jarfile /a.jar", "custom-jar"],
    ["Download failed: ENOSPC", "storage"],
    ["EACCES opening the server file", "storage"],
    ["Download failed: ETIMEDOUT", "download"],
  ] as const;
  for (const [message, kind] of cases) {
    assert.equal(
      diagnoseLauncherFailure({ error: null, logs: [log(message)] }),
      kind,
    );
  }
});

test("reads the launcher error as well as the logs", () => {
  assert.equal(
    diagnoseLauncherFailure({ error: "port 38765 in use", logs: [] }),
    "port-in-use",
  );
});

test("does not guess a fix for unrecognized output", () => {
  assert.equal(
    diagnoseLauncherFailure({ error: "exited with code 1", logs: [] }),
    "unknown",
  );
  assert.equal(diagnoseLauncherFailure(undefined), "unknown");
});

test("a cache hit, successful download or interrupted transfer from earlier cannot explain a Java exit", () => {
  for (const activity of [
    "SoulFire already downloaded and verified",
    "Fetching SoulFire checksum metadata...",
    "Download failed: ETIMEDOUT",
  ]) {
    const failure = launcherFailure("run", "Java exited with code 1", {
      startedAt: 100,
      processStartedAt: 200,
      status: "failed",
      error: null,
      logs: [log(activity)],
      exitCode: 1,
    });
    assert.deepEqual(failure, {
      kind: "unknown",
      operation: "launch",
      retryable: true,
      stage: "start",
      exitCode: 1,
      prepareMs: 100,
    });
  }
  assert.equal(
    diagnoseLauncherFailure({
      error: "Java exited with code 1",
      logs: [log("SoulFire already downloaded and verified")],
    }),
    "unknown",
  );
});

test("the failing operation takes precedence over earlier log entries", () => {
  assert.equal(
    launcherFailure("run", "Download failed: EACCES", {
      status: "failed",
      error: null,
      logs: [log("address already in use")],
      operation: "runtime",
      startedAt: 0,
      processStartedAt: null,
      exitCode: null,
    }).kind,
    "storage",
  );
  assert.equal(
    launcherFailure("run", "JVM checksum verification failed").kind,
    "download",
  );
  assert.equal(
    launcherFailure("run", "Download failed: ETIMEDOUT").kind,
    "download",
  );
  assert.equal(
    launcherFailure("run", "No custom server jar is selected").retryable,
    false,
  );
  assert.equal(
    launcherFailure("run", "Failed to read launcher settings").operation,
    "settings",
  );
  assert.equal(
    launcherFailure("run", "Software rendering requires SoulFire server 2.11")
      .kind,
    "settings",
  );
  assert.equal(launcherFailure("sign-in", "network error").kind, "sign-in");
});

test("resume requires a saved partial and the official server must actually exist", () => {
  const snapshot = {
    status: "failed",
    error: null,
    startedAt: 1,
    processStartedAt: null,
    operation: "runtime",
    exitCode: null,
    logs: [],
  } as const;
  const interrupted = launcherFailure("run", "connection closed", {
    ...snapshot,
    logs: [],
    canResume: true,
  });
  assert.equal(interrupted.canResume, true);
  assert.equal(interrupted.operation, "runtime");
  assert.equal(interrupted.kind, "download");
  assert.equal(launcherFailure("run", "Incomplete download").kind, "download");
  const missing = launcherFailure(
    "run",
    "Download failed (HTTP 404) for a private URL",
  );
  assert.equal(missing.retryable, false);
  assert.equal(missing.canResume, undefined);
});

test("startup help links to the matching symptom in a supported docs language", () => {
  for (const [language, prefix] of [
    ["en-US", ""],
    ["de-DE", "/de"],
    ["ru-RU", "/ru"],
    ["pl-PL", "/pl"],
    ["fr-FR", ""],
  ] as const) {
    const failure = launcherFailure("run", "Could not bind to port");
    assert.equal(
      launcherHelpUrl(failure.kind, language),
      `https://soulfiremc.com${prefix}/docs/troubleshooting/launcher#port-in-use`,
    );
  }
  assert.equal(
    launcherHelpUrl("sign-in", "en-US"),
    "https://soulfiremc.com/docs/troubleshooting/launcher#sign-in",
  );
});

test("a long Java trace preserves the launch cause without reusing preparation errors", () => {
  const diagnostics = {
    error: "Java exited with code 1",
    processStartedAt: 100,
    logs: [
      log("access is denied"),
      {
        ...log("Caused by: java.nio.file.AccessDeniedException: cache"),
        timestamp: 101,
      },
      ...Array.from({ length: 100 }, () => ({
        ...log("at example.Main.run(Main.java:7)"),
        timestamp: 102,
      })),
    ],
  };
  assert.equal(diagnoseLauncherFailure(diagnostics, "start"), "storage");
  assert.equal(
    diagnoseLauncherFailure(
      { ...diagnostics, logs: [log("access is denied")] },
      "start",
    ),
    "unknown",
  );
  assert.equal(
    diagnoseLauncherFailure(
      {
        ...diagnostics,
        logs: [
          {
            ...log("java.lang.UnsatisfiedLinkError: missing library"),
            timestamp: 102,
          },
        ],
      },
      "start",
    ),
    "java",
  );
});
