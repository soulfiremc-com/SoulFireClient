import { expect } from "bun:test";
import { Effect, Exit, Fiber } from "effect";
import { AtomRegistry } from "effect/reactivity";
import { SecureRandom } from "effect/crypto";
import { ProviderApiError } from "@/lib/provider-request.ts";
import { effectTest } from "@/tests/effect-test";
import { makeProviderAtom, reportedProviderTask } from "./use-provider-task.ts";

effectTest("a failed provider task reports its error and settles", () =>
  Effect.gen(function* () {
    const reported: unknown[] = [];
    const exit = yield* Effect.exit(
      reportedProviderTask(ProviderApiError.new("rejected"), (failure) => {
        reported.push(failure);
      }),
    );
    expect(Exit.isSuccess(exit)).toBe(true);
    expect(reported).toEqual([ProviderApiError.new("rejected")]);
  }),
);

effectTest("an interrupted provider task reports nothing", () =>
  Effect.gen(function* () {
    const reported: unknown[] = [];
    const fiber = yield* Effect.forkChild(
      reportedProviderTask(Effect.never, (failure) => {
        reported.push(failure);
      }),
    );
    yield* Effect.yieldNow;
    yield* Fiber.interrupt(fiber);
    expect(reported).toEqual([]);
  }),
);

effectTest("the provider atom supplies fresh secure purchase IDs", () =>
  Effect.gen(function* () {
    const registry = AtomRegistry.make();
    const atom = makeProviderAtom();
    const ids = new Set<string>();
    const generate = Effect.gen(function* () {
      const random = yield* SecureRandom.SecureRandom;
      const id = yield* random.uuidV4();
      ids.add(id);
    });
    for (let i = 0; i < 2; i++) {
      registry.set(atom, generate);
      yield* AtomRegistry.getResult(registry, atom, { suspendOnWaiting: true });
    }
    expect(ids.size).toBe(2);
  }),
);
