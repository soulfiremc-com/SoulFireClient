import { failTestPromise } from "@/tests/run-test-promise";
import assert from "node:assert/strict";
import { test } from "node:test";
import { Code, ConnectError } from "@connectrpc/connect";
import { init } from "i18next";
import { Effect } from "effect";
import { toast } from "sonner";
import { DemoReadOnlyError } from "@/lib/instance-mutations.ts";
import { effectTest } from "@/tests/effect-test";
import { clearToasts } from "@/tests/toasts.ts";
import { describeError, toastMutation } from "./error-toast.ts";

function shownToasts() {
  return toast.getToasts().flatMap((item) => ("dismiss" in item ? [] : [item]));
}

await init({
  lng: "en-US",
  resources: {
    "en-US": {
      common: {
        errorToast: {
          connection: "Could not reach the server.",
          authentication: "Sign in again.",
          permission: "No permission.",
        },
      },
    },
  },
});

test("connection problems get a fixed hint instead of the raw message", () => {
  assert.equal(
    describeError(new ConnectError("socket hang up", Code.Unavailable)),
    "Could not reach the server.",
  );
  assert.equal(
    describeError(new ConnectError("denied", Code.PermissionDenied)),
    "No permission.",
  );
});

test("other server errors show the server's message without the code prefix", () => {
  assert.equal(
    describeError(new ConnectError("Proxy address is invalid", Code.Internal)),
    "Proxy address is invalid",
  );
});

test("errors without a server message have no description", () => {
  assert.equal(describeError(new Error("boom")), undefined);
  assert.equal(describeError(new ConnectError("", Code.Internal)), undefined);
});

const messages = {
  loading: "Removing",
  success: "Removed",
  error: "Could not remove",
};

// Waits for the mutation to settle, whether it fails or not, and for the toast update after it.
const settle = (promise: Promise<unknown>) =>
  Effect.promise(() => promise).pipe(
    Effect.exit,
    Effect.andThen(Effect.yieldNow),
  );

effectTest(
  "a rejected demo write closes the loading toast without an error",
  () =>
    Effect.gen(function* () {
      clearToasts();
      const promise = failTestPromise(DemoReadOnlyError.make({}));
      yield* settle(toastMutation(promise, messages));
      const shown = new Set(shownToasts().map((item) => item.title));
      assert.ok(!shown.has("Removing"));
      assert.ok(!shown.has("Could not remove"));
    }),
);

effectTest("a failed write replaces the loading toast with the reason", () =>
  Effect.gen(function* () {
    clearToasts();
    const promise = failTestPromise(
      new ConnectError("socket hang up", Code.Unavailable),
    );
    yield* settle(toastMutation(promise, messages));
    const failed = shownToasts().find(
      (item) => item.title === "Could not remove",
    );
    assert.equal(failed?.type, "error");
    assert.equal(failed.description, "Could not reach the server.");
    assert.ok(!shownToasts().some((item) => item.title === "Removing"));
  }),
);
