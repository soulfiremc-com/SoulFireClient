import assert from "node:assert/strict";
import { test } from "node:test";
import { requireField } from "./require-field";

test("required fields preserve explicit null and falsy values", () => {
  for (const value of [null, false, 0, ""]) {
    assert.equal(requireField(value, "setting"), value);
  }
});

test("a missing field names the absent server value", () => {
  assert.throws(
    () => {
      requireField(undefined, "a setting ID");
    },
    {
      name: "Error",
      message: "The server response is missing a setting ID",
    },
  );
});
