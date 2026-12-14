import { Effect } from "effect";
import type { QueryClient, QueryKey } from "@tanstack/react-query";
import type { BotGetDialogResponse } from "@/generated/soulfire/bot_pb";
import { appManagedRuntime } from "@/lib/runtime.ts";

export function applyServerDialogRefresh(
  client: QueryClient,
  queryKey: QueryKey,
  expectedScreenId: string,
  state: BotGetDialogResponse | undefined,
): Promise<void> {
  return appManagedRuntime.runPromise(
    Effect.suspend(() => {
      if (!state) {
        void client.invalidateQueries({ queryKey });
        return Effect.void;
      }
      if (
        client.getQueryData<BotGetDialogResponse>(queryKey)?.dialog
          ?.screenId !== expectedScreenId
      ) {
        return Effect.void;
      }
      return Effect.promise(() => client.cancelQueries({ queryKey })).pipe(
        Effect.andThen(
          Effect.sync(() => {
            client.setQueryData<BotGetDialogResponse>(queryKey, (current) =>
              current?.dialog?.screenId === expectedScreenId ? state : current,
            );
          }),
        ),
      );
    }),
  );
}
