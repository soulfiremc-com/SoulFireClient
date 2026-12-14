import { useAtomSet } from "@effect/atom-react";
import { useNavigate } from "@tanstack/react-router";
import { Cause, Console, Effect } from "effect";
import { Atom } from "effect/reactivity";
import { toast } from "sonner";
import i18n from "@/lib/i18n";
import { disconnectSession } from "@/lib/web-rpc.ts";

/**
 * Signs out, stops the local server, and opens the start page. A server that
 * does not stop still ends the session, and the user sees a warning.
 */
export const disconnectSessionAtom = Atom.fn(
  Effect.fn("disconnectSessionAction")(function* (
    openStartPage: () => Promise<void>,
  ) {
    const toastId = yield* Effect.sync(() =>
      toast.loading(i18n.t("common:userSidebar.logOutToast.loading")),
    );
    yield* Effect.gen(function* () {
      const { stopError } = yield* disconnectSession();
      yield* Effect.sync(() => {
        if (stopError === null) {
          toast.success(i18n.t("common:userSidebar.logOutToast.success"), {
            id: toastId,
          });
        } else {
          toast.warning(i18n.t("common:userSidebar.logOutToast.stopError"), {
            id: toastId,
          });
        }
      });
      yield* Effect.promise(openStartPage);
    }).pipe(
      Effect.catchCause((cause) =>
        Console.error(cause.pipe(Cause.squash)).pipe(
          Effect.andThen(
            Effect.sync(() => {
              toast.error(i18n.t("common:userSidebar.logOutToast.error"), {
                id: toastId,
              });
            }),
          ),
        ),
      ),
    );
  }),
).pipe(Atom.keepAlive);

export function useDisconnectSession() {
  const navigate = useNavigate();
  const disconnect = useAtomSet(disconnectSessionAtom, { mode: "promise" });
  return () => disconnect(() => navigate({ to: "/", replace: true }));
}
