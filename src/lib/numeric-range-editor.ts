import { Effect, Exit } from "effect";
import { appManagedRuntime } from "@/lib/runtime.ts";
import { updateNumericRange, type NumericRange } from "./numeric-setting-value";

/**
 * Builds range writes when one bound changes. The other bound comes from the
 * newest write that has not failed, so a failed write is never sent again.
 */
export class NumericRangeEditor {
  #confirmed: NumericRange;
  #baseline: NumericRange;
  // Writes in the order they were sent.
  readonly #pending: NumericRange[] = [];

  constructor(value: NumericRange) {
    this.#confirmed = value;
    this.#baseline = value;
  }

  startEdit(value: NumericRange) {
    if (this.#pending.length === 0) this.#confirmed = value;
    // A refetch can still describe an earlier write while newer edits are queued.
    this.#baseline = this.#pending.at(-1) ?? value;
  }

  save(
    bound: "min" | "max",
    value: number,
    commit: (value: NumericRange) => void | Promise<void>,
  ): Promise<void> {
    const next = updateNumericRange(this.#baseline, bound, value);
    this.#pending.push(next);
    const finish = (failed: boolean) => {
      this.#pending.splice(this.#pending.indexOf(next), 1);
      if (failed && this.#baseline === next) {
        this.#baseline = this.#pending.at(-1) ?? this.#confirmed;
      }
    };
    return appManagedRuntime.runPromise(
      Effect.gen({ self: this }, function* () {
        const outcome = yield* Effect.exit(
          Effect.sync(() => commit(next)).pipe(
            Effect.flatMap((result) =>
              Effect.promise(() => Promise.resolve(result)),
            ),
          ),
        );
        if (Exit.isFailure(outcome)) {
          finish(true);
          return yield* Effect.failCause(outcome.cause);
        }
        this.#confirmed = next;
        finish(false);
        return undefined;
      }),
    );
  }
}
