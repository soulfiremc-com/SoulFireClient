import assert from "node:assert/strict";
import { Effect, Exit } from "effect";
import { FixtureError, effectTest, runTestPromise } from "@/tests/effect-test";
import { copyMinecraftText } from "./minecraft-client-actions";

function browser(clipboard?: { writeText: (text: string) => Promise<void> }) {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- test double implements only the members this test uses
  return { navigator: { clipboard } } as unknown as Window;
}

effectTest(
  "native copy uses the requested window until clipboard access is revoked",
  () =>
    Effect.gen(function* () {
      const value = "Minecraft text";
      const copied: string[] = [];
      const write = Proxy.revocable(
        (text: string) =>
          runTestPromise(
            Effect.sync(() => {
              copied.push(text);
            }),
          ),
        {},
      );
      const win = browser({ writeText: write.proxy });
      yield* copyMinecraftText(value, win);
      assert.deepEqual(copied, [value]);
      write.revoke();
      const exit = yield* Effect.exit(
        copyMinecraftText("after revocation", win),
      );
      assert.ok(Exit.isSuccess(exit));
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

effectTest("an asynchronous clipboard denial remains handled", () =>
  Effect.gen(function* () {
    const win = browser({
      writeText: () =>
        FixtureError.make({ message: "Test failure" }).pipe(
          Effect.fail,
          runTestPromise,
        ),
    });
    const exit = yield* Effect.exit(copyMinecraftText("Minecraft text", win));
    assert.ok(Exit.isSuccess(exit));
  }),
);
