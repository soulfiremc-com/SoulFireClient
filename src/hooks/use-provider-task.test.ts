import { expect, test } from "bun:test";
import { Effect, Exit, Fiber } from "effect";
import { ProviderApiError } from "@/lib/provider-request.ts";
import { reportedProviderTask } from "./use-provider-task.ts";

test("a failed provider task reports its error and settles", async () => {
  const reported: unknown[] = [];
  const exit = await Effect.runPromiseExit(
    reportedProviderTask(ProviderApiError.new("rejected"), (failure) => {
      reported.push(failure);
    }),
  );
  expect(Exit.isSuccess(exit)).toBe(true);
  expect(reported).toEqual([ProviderApiError.new("rejected")]);
});

test("an interrupted provider task reports nothing", async () => {
  const reported: unknown[] = [];
  await Effect.runPromise(
    Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(
        reportedProviderTask(Effect.never, (failure) => {
          reported.push(failure);
        }),
      );
      yield* Effect.yieldNow;
      yield* Fiber.interrupt(fiber);
    }),
  );
  expect(reported).toEqual([]);
});
