import assert from "node:assert/strict";
import { lockPovPointer, PovPointerLockError } from "./pov-pointer-lock.ts";

import { Cause, Effect, Schema } from "effect";
import { effectTest } from "@/tests/effect-test";

/** Waits for a Promise from the code under test and gives its rejection. */
const rejection = (lock: Promise<void>) =>
  Effect.promise(() => lock).pipe(
    Effect.sandbox,
    Effect.flip,
    Effect.map(Cause.squash),
  );

function domError(name: string, message: string) {
  return Object.assign(new Error(message), { name });
}

const cooldown = () =>
  domError(
    "SecurityError",
    "Pointer lock cannot be acquired immediately after the user has exited the lock.",
  );

function canvas(results: (Error | undefined)[]) {
  const calls: unknown[] = [];
  return {
    calls,
    target: {
      requestPointerLock: (options?: unknown) => {
        calls.push(options);
        const result = results.shift();
        return result ? Promise.reject(result) : Promise.resolve();
      },
    } as Pick<HTMLCanvasElement, "requestPointerLock">,
  };
}

effectTest("locks with raw mouse input on the first try", () =>
  Effect.gen(function* () {
    const { calls, target } = canvas([undefined]);
    yield* Effect.promise(() => lockPovPointer(target));
    assert.deepEqual(calls, [{ unadjustedMovement: true }]);
  }),
);

effectTest("falls back to adjusted input when raw input is unsupported", () =>
  Effect.gen(function* () {
    const { calls, target } = canvas([
      domError("NotSupportedError", "unadjustedMovement"),
      undefined,
    ]);
    yield* Effect.promise(() => lockPovPointer(target));
    assert.deepEqual(calls, [{ unadjustedMovement: true }, undefined]);
  }),
);

effectTest("retries once after the post-release cooldown", () =>
  Effect.gen(function* () {
    const { calls, target } = canvas([cooldown(), undefined]);
    yield* Effect.promise(() => lockPovPointer(target, { cooldownMs: 0 }));
    assert.equal(calls.length, 2);
  }),
);

effectTest("reports a cooldown when the retry is also blocked", () =>
  Effect.gen(function* () {
    const { target } = canvas([cooldown(), cooldown()]);
    const error = yield* rejection(lockPovPointer(target, { cooldownMs: 0 }));
    assert.ok(
      Schema.is(PovPointerLockError)(error) && error.reason === "cooldown",
    );
  }),
);

effectTest("does not retry when the browser denies capture", () =>
  Effect.gen(function* () {
    const { calls, target } = canvas([
      domError(
        "SecurityError",
        "The root document of this element is not valid for pointer lock.",
      ),
    ]);
    const error = yield* rejection(lockPovPointer(target, { cooldownMs: 0 }));
    assert.ok(
      Schema.is(PovPointerLockError)(error) && error.reason === "denied",
    );
    assert.equal(calls.length, 1);
  }),
);
