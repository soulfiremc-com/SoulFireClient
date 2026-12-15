import { expect } from "bun:test";
import { Cause, Effect, Exit } from "effect";
import { effectTest } from "@/tests/effect-test";
import { perform, storyPlay } from "./effect-play.ts";

effectTest("perform returns plain values and awaits Promises", () =>
  Effect.gen(function* () {
    const plain = yield* perform(() => "plain");
    const awaited = yield* perform(() => Promise.resolve("awaited"));
    expect(plain).toBe("plain");
    expect(awaited).toBe("awaited");
  }),
);

effectTest(
  "perform turns a failed interaction into a defect with the original error",
  () =>
    Effect.gen(function* () {
      const thrown = new Error("assertion failed");
      const rejected = new Error("element not found");
      const throwing = yield* Effect.exit(
        perform(() => {
          // oxlint-disable-next-line effect-native/no-throw -- This test checks a synchronous assertion separately from a rejected Promise.
          throw thrown;
        }),
      );
      const rejecting = yield* Effect.exit(
        perform(() => Promise.reject(rejected)),
      );
      for (const [exit, error] of [
        [throwing, thrown],
        [rejecting, rejected],
      ] as const) {
        expect(Exit.isFailure(exit)).toBe(true);
        if (Exit.isFailure(exit)) {
          expect(Cause.hasDies(exit.cause)).toBe(true);
          expect(Cause.squash(exit.cause)).toBe(error);
        }
      }
    }),
);

effectTest("storyPlay runs the steps in order with the story context", () =>
  Effect.gen(function* () {
    const steps: string[] = [];
    const play = storyPlay(function* (context: { readonly name: string }) {
      steps.push(`start ${context.name}`);
      yield* perform(() => Promise.resolve());
      steps.push("after await");
    });
    yield* Effect.promise(() => play({ name: "story" }));
    expect(steps).toEqual(["start story", "after await"]);
  }),
);

effectTest("storyPlay rejects with the error of the failing step", () =>
  Effect.gen(function* () {
    const failure = new Error("expected the dialog to be visible");
    const play = storyPlay(function* () {
      yield* Effect.die(failure);
    });
    const result = yield* Effect.exit(Effect.promise(() => play(undefined)));
    expect(Exit.isFailure(result)).toBe(true);
    if (Exit.isFailure(result))
      expect(Cause.squash(result.cause)).toBe(failure);
  }),
);
