import { Option } from "effect";

// Reading the property itself can fail before getItem or setItem runs.
// Resolve it on each access so a later permission change takes effect.
export function localStorageOrUndefined(
  host: Pick<Window, "localStorage"> = globalThis,
) {
  return Option.getOrUndefined(Option.liftThrowable(() => host.localStorage)());
}
