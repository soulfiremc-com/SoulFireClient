import { forkApp } from "@/lib/runtime";
import { Console, Effect, Stream } from "effect";
import { externalCall } from "@/lib/external-call";
import { readyVersions } from "@/lib/desktop-subscription";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { desktop, isDesktopApp } from "@/lib/desktop.ts";

/**
 * Asks desktop users to restart when an update has downloaded. Restarting stops
 * running bots, so the toast stays until the user chooses. Without a choice,
 * the update installs the next time SoulFire quits.
 */
export function UpdateReadyPrompt() {
  const { i18n } = useTranslation("common");

  useEffect(() => {
    // Read text when the toast shows. Depending on `t` would re-run this
    // effect on a language change and bring back a toast the user put off.
    const t = i18n.getFixedT(null, "common");
    if (!isDesktopApp()) return undefined;
    const controller = new AbortController();
    const show = (version: string) => {
      toast.info(t("updateReady.title", { version }), {
        id: "update-ready",
        description: t("updateReady.description"),
        duration: Number.POSITIVE_INFINITY,
        action: {
          label: t("updateReady.restart"),
          onClick: () => {
            forkApp(
              externalCall(() => desktop.updates.installNow()).pipe(
                Effect.catchTag("ExternalCallError", (error) =>
                  Console.error(error),
                ),
              ),
            );
          },
        },
        cancel: { label: t("updateReady.later"), onClick: () => {} },
      });
    };
    forkApp(
      readyVersions(desktop.updates).pipe(
        Stream.runForEach((version) =>
          Effect.sync(() => {
            show(version);
          }),
        ),
      ),
      { signal: controller.signal },
    );
    return () => {
      controller.abort();
    };
  }, [i18n]);

  return null;
}
