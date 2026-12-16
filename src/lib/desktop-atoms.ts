import { logDesktopFailure } from "@/lib/desktop-report";
import { Effect } from "effect";
import { Atom } from "effect/reactivity";
import { desktop } from "@/lib/desktop.ts";
import { externalCall } from "@/lib/external-call.ts";

/** Opens a link in the system browser of the desktop app. Failures are logged. */
export const openExternalLinkAtom = Atom.fn(
  (href: string) =>
    externalCall(() => desktop.shell.openExternal(href)).pipe(
      Effect.catch(logDesktopFailure),
    ),
  { concurrent: true },
).pipe(Atom.keepAlive);

export type DesktopFolder = "config" | "data";

/** Opens the app's config or data folder in the file manager. Failures are logged. */
export const openDesktopFolderAtom = Atom.fn(
  Effect.fn("openDesktopFolder")(
    function* (folder: DesktopFolder) {
      const path = yield* externalCall(() =>
        folder === "config"
          ? desktop.path.appConfigDir()
          : desktop.path.appLocalDataDir(),
      );
      yield* externalCall(() => desktop.shell.openPath(path));
    },
    Effect.catchTag("ExternalCallError", logDesktopFailure),
  ),
  { concurrent: true },
).pipe(Atom.keepAlive);
