import { SecureRandom } from "effect/crypto";
import assert from "node:assert/strict";
import { Effect } from "effect";
import { effectTest } from "../../src/tests/effect-test";
import { reportIpc } from "./report";

effectTest(
  "IPC rejections and defects return unique safe operation IDs",
  () =>
    Effect.gen(function* () {
      const denied = yield* reportIpc(
        "fs:watch",
        Effect.fail("private-marker"),
      ).pipe(Effect.flip);
      const defect = yield* reportIpc(
        "fs:watch",
        Effect.sync(() => assert.fail("private-marker")),
      ).pipe(Effect.flip);
      assert.match(
        denied.message,
        /^Desktop request failed \([\da-f-]{36}\)$/u,
      );
      assert.match(
        defect.message,
        /^Desktop request failed \([\da-f-]{36}\)$/u,
      );
      assert.notEqual(denied.message, defect.message);
      const ok = yield* reportIpc("fs:watch", Effect.succeed(12));
      assert.equal(ok, 12);
    }),
  { layer: SecureRandom.layerWebCrypto },
);
