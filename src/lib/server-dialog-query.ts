import type { QueryClient, QueryKey } from "@tanstack/react-query";
import { Effect } from "effect";
import type { BotGetDialogResponse } from "@/generated/soulfire/bot_pb";

/**
 * Puts the dialog state that an action returned into the cache, unless the
 * cached dialog already moved to another screen. Without a state, the cache
 * entry is refetched instead.
 */
export const applyServerDialogRefresh = Effect.fn("applyServerDialogRefresh")(
  function* (
    client: QueryClient,
    queryKey: QueryKey,
    expectedScreenId: string,
    state: BotGetDialogResponse | undefined,
  ) {
    if (!state) {
      yield* Effect.sync(() => {
        void client.invalidateQueries({ queryKey });
      });
      return;
    }
    if (
      client.getQueryData<BotGetDialogResponse>(queryKey)?.dialog?.screenId !==
      expectedScreenId
    ) {
      return;
    }
    yield* Effect.promise(() => client.cancelQueries({ queryKey }));
    yield* Effect.sync(() => {
      client.setQueryData<BotGetDialogResponse>(queryKey, (current) =>
        current?.dialog?.screenId === expectedScreenId ? state : current,
      );
    });
  },
);
