import { Result } from "effect";

/** Only an absent response field is invalid. The server may send an explicit null. */
export function requireField<T>(
  value: T | undefined,
  name: string,
): Result.Result<T, string> {
  return value === undefined
    ? Result.fail(`The server response is missing ${name}`)
    : Result.succeed(value);
}
