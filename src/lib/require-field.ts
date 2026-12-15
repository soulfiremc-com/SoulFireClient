import { assertDefined } from "./assert-defined";

/** Only an absent response field is invalid. The server may send an explicit null. */
export function requireField<T>(value: T | undefined, name: string): T {
  return value === null
    ? value
    : assertDefined(value, `The server response is missing ${name}`);
}
