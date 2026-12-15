import assert from "node:assert/strict";
import { test } from "node:test";
import { create } from "@bufbuild/protobuf";
import { PovFrameSchema } from "@/generated/soulfire/pov_pb";
import { denyBrowserAccess } from "@/tests/blocked-storage";
import { PovPresenter } from "./pov-presenter";

test("paced presentation keeps only the newest frame and closes replaced frames", () => {
  let scheduled: FrameRequestCallback | undefined;
  let closes = 0;
  let clones = 0;
  let draws = 0;
  const failures: Error[] = [];
  let denyCloning = false;
  let denyDrawing = false;
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- test double implements only the members this test uses
  const frame = {
    clone() {
      if (denyCloning) denyBrowserAccess();
      clones++;
      return {
        close() {
          closes++;
        },
      };
    },
  } as unknown as VideoFrame;
  const presenter = new PovPresenter(
    (_frame, metadata) => {
      if (denyDrawing) denyBrowserAccess();
      draws++;
      assert.equal(metadata.sequence, 2n);
    },
    (callback) => {
      scheduled = callback;
      return 1;
    },
    () => {
      scheduled = undefined;
    },
    true,
    (error) => {
      assert.equal(closes, 4);
      failures.push(error);
    },
  );
  presenter.present(frame, create(PovFrameSchema, { sequence: 1n }));
  presenter.present(frame, create(PovFrameSchema, { sequence: 2n }));
  assert.equal(clones, 2);
  assert.equal(closes, 1);
  assert.equal(draws, 0);
  scheduled?.(0);
  assert.equal(draws, 1);
  assert.equal(closes, 2);
  presenter.present(frame, create(PovFrameSchema));
  presenter.reset();
  assert.equal(closes, 3);
  assert.equal(typeof scheduled, "undefined");

  denyDrawing = true;
  presenter.present(frame, create(PovFrameSchema));
  scheduled?.(0);
  assert.deepEqual(
    failures.map((error) => error.name),
    ["SecurityError"],
  );
  assert.equal(closes, 4, "Close the queued clone even if drawing fails");
  presenter.reset();
  assert.equal(closes, 4, "Reset must not close the failed frame twice");

  presenter.present(frame, create(PovFrameSchema));
  denyCloning = true;
  assert.throws(
    () => {
      presenter.present(frame, create(PovFrameSchema));
    },
    { name: "SecurityError" },
  );
  presenter.reset();
  assert.equal(
    closes,
    5,
    "A failed replacement leaves one owned frame for teardown",
  );
});
