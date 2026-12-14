import { expect } from "bun:test";
import { Effect, Exit, Fiber } from "effect";
import { ProviderApiError } from "@/lib/provider-request.ts";
import { effectTest } from "@/tests/effect-test";
import { reportedProviderTask } from "./use-provider-task.ts";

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
