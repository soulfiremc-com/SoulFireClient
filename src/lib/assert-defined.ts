/** Returns a value that must exist, and fails with `message` when it is missing. */
export function assertDefined<T>(value: T, message: string): NonNullable<T> {
  if (value === undefined || value === null) {
    // oxlint-disable-next-line effect-native/no-throw -- The synchronous invariant check narrows its result to a non-nullable value.
    throw new Error(message);
  }
  return value;
}
