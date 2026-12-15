import assert from "node:assert/strict";
import { Effect, Exit } from "effect";
import { effectTest, runTestPromise } from "@/tests/effect-test";
import { copyMinecraftText } from "./minecraft-client-actions";

function browser(clipboard?: { writeText: (text: string) => Promise<void> }) {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- test double implements only the members this test uses
  return { navigator: { clipboard } } as unknown as Window;
}

effectTest("native copy forwards text to the requested browser window", () =>
  Effect.gen(function* () {
    const value = "Minecraft text";
    const copied: string[] = [];
    const win = browser({
      writeText: (text) =>
        runTestPromise(
          Effect.sync(() => {
            copied.push(text);
          }),
        ),
    });
    yield* copyMinecraftText(value, win);
    assert.deepEqual(copied, [value]);
  }),
);

effectTest(
  "an unavailable clipboard cannot fail a completed Minecraft action",
  () =>
    Effect.gen(function* () {
      const exit = yield* Effect.exit(
        copyMinecraftText("Minecraft text", browser()),
      );
      assert.ok(Exit.isSuccess(exit));
    }),
);

effectTest(
  "a clipboard method that throws synchronously cannot fail a completed action",
  () =>
    Effect.gen(function* () {
      const win = browser({
        writeText: () => {
          // oxlint-disable-next-line effect-native/no-throw -- Model a clipboard implementation that throws before returning a Promise.
          throw new Error("Test failure");
        },
      });
      const exit = yield* Effect.exit(copyMinecraftText("Minecraft text", win));
      assert.ok(Exit.isSuccess(exit));
    }),
);

effectTest("an asynchronous clipboard denial remains handled", () =>
  Effect.gen(function* () {
    const win = browser({
      writeText: () => runTestPromise(Effect.die(new Error("Test failure"))),
    });
    const exit = yield* Effect.exit(copyMinecraftText("Minecraft text", win));
    assert.ok(Exit.isSuccess(exit));
  }),
);
