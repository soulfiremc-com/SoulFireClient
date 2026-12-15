import { Result } from "effect";
import assert from "node:assert/strict";

export function expectSuccess<T, E>(result: Result.Result<T, E>): T {
  assert.ok(Result.isSuccess(result));
  return result.success;
}
