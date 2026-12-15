import { Result } from "effect";
import assert from "node:assert/strict";
import { test } from "node:test";
import { requireField } from "./require-field";

test("required fields preserve explicit null and falsy values", () => {
  for (const value of [null, false, 0, ""]) {
    const result = requireField(value, "setting");
    assert.ok(Result.isSuccess(result));
    assert.equal(result.success, value);
  }
});

test("a missing field names the absent server value", () => {
  const result = requireField(undefined, "a setting ID");
  assert.ok(Result.isFailure(result));
  assert.equal(result.failure, "The server response is missing a setting ID");
});
