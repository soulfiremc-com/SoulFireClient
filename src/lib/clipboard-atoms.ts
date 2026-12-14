import { Console, Effect, Schema } from "effect";
import { TaggedError as TaggedFailure } from "effect/Schema";
import { Atom } from "effect/reactivity";
import { toast } from "sonner";
import i18n from "@/lib/i18n";

export class ClipboardWriteError extends TaggedFailure<
  ClipboardWriteError,
  { readonly brand: unique symbol }
>()("ClipboardWriteError", {
  cause: Schema.Unknown,
}) {}

function truncate(text: string, maxLength: number): string {
  if (text.length <= maxLength) {
    return text;
  }
  return `${text.slice(0, maxLength - 3)}...`;
}

/** Writes text to the clipboard. */
export const writeClipboard = (text: string) =>
  Effect.tryPromise({
    try: () => navigator.clipboard.writeText(text),
    catch: (cause) => ClipboardWriteError.make({ cause }),
  });

/**
 * Copies text and shows a toast. It succeeds with whether the copy worked,
 * so callers can confirm it in place. Sensitive text is not repeated in the
 * toast.
 */
export const copyToClipboardAtom = Atom.fn(
  Effect.fn("copyToClipboard")(function* ({
    text,
    sensitive,
  }: {
    readonly text: string;
    readonly sensitive: boolean;
  }) {
    return yield* writeClipboard(text).pipe(
      Effect.andThen(() =>
        Effect.sync(() => {
          toast.success(
            sensitive
              ? i18n.t("common:clipboardCopy.sensitiveSuccess")
              : i18n.t("common:clipboardCopy.success", {
                  content: truncate(text, 50),
                }),
          );
          return true;
        }),
      ),
      Effect.catchTag("ClipboardWriteError", (error) =>
        Console.error(error.cause).pipe(
          Effect.andThen(
            Effect.sync(() => {
              toast.error(i18n.t("common:clipboardCopy.error"));
              return false;
            }),
          ),
        ),
      ),
    );
  }),
  { concurrent: true },
  // A copy from a menu finishes after the menu closes.
).pipe(Atom.keepAlive);
