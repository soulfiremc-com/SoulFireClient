import { Effect, Schema } from "effect";
import { Atom } from "effect/reactivity";
import { TaggedError as TaggedFailure } from "effect/Schema";
import { toast } from "sonner";
import { desktop, isDesktopApp } from "@/lib/desktop";
import { t } from "i18next";

class MinecraftCopyError extends TaggedFailure<
  MinecraftCopyError,
  { readonly brand: unique symbol }
>()("MinecraftCopyError", { cause: Schema.Unknown }) {}

/**
 * Copies text that the Minecraft client asked for. A failed copy shows a
 * toast and never fails the action that sent the text.
 */
export const copyMinecraftText = Effect.fn("copyMinecraftText")(function* (
  text: string,
  win: Window = globalThis.window,
) {
  yield* Effect.tryPromise({
    try: () => win.navigator.clipboard.writeText(text),
    catch: (cause) => MinecraftCopyError.make({ cause }),
  }).pipe(
    Effect.catchTag("MinecraftCopyError", () =>
      Effect.sync(() => {
        toast.error(t("common:minecraftActions.copyError"));
      }),
    ),
  );
});

/** Copies text from code that is not an Effect, such as a POV stream callback. */
export const copyMinecraftTextAtom = Atom.fn(
  ({ text, win }: { readonly text: string; readonly win: Window }) =>
    copyMinecraftText(text, win),
  { concurrent: true },
  // A copy that is still running when the player closes still finishes.
).pipe(Atom.keepAlive);

export function openMinecraftUrl(
  value: string,
  win: Window = globalThis.window,
  beforeOpen?: () => void,
) {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return;
  beforeOpen?.();
  if (isDesktopApp()) {
    void desktop.shell
      .openExternal(url.href)
      .catch(() => toast.error(t("common:minecraftActions.openError")));
    return;
  }
  const opened = win.open("about:blank", "_blank");
  if (opened) {
    opened.opener = null;
    opened.location.href = url.href;
    return;
  }
  toast.info(t("common:minecraftActions.popupBlocked"), {
    action: {
      label: t("common:minecraftActions.openLink"),
      onClick: () => {
        win.open(url.href, "_blank", "noopener,noreferrer");
      },
    },
  });
}
