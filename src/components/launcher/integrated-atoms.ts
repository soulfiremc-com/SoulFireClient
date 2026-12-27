import { Console, Effect } from "effect";
import { Atom } from "effect/reactivity";
import { toast } from "sonner";
import { withProgressToast } from "@/lib/atom-toast.ts";
import type { DesktopCustomSoulFireServerJar } from "@/lib/desktop-api.ts";
import { desktop } from "@/lib/desktop.ts";
import { type ExternalCallError, externalCall } from "@/lib/external-call.ts";
import type {
  IntegratedStartup,
  IntegratedStartupCallbacks,
} from "@/lib/integrated-startup.ts";
import i18n from "@/lib/i18n";

const listCustomJars = externalCall(() =>
  desktop.integratedServer.listCustomJars(),
);

/** Loads the imported server jars. A failure is logged. */
export const loadCustomJarsAtom = Atom.fn(
  ({
    onLoaded,
    onFailed,
  }: {
    readonly onLoaded: (jars: DesktopCustomSoulFireServerJar[]) => void;
    readonly onFailed: () => void;
  }) =>
    listCustomJars.pipe(
      Effect.tap((jars) =>
        Effect.sync(() => {
          onLoaded(jars);
        }),
      ),
      Effect.tapError((error) =>
        Console.error(error).pipe(Effect.andThen(Effect.sync(onFailed))),
      ),
    ),
);

/**
 * Asks for a jar file and imports it. It succeeds with the imported jar and
 * the new jar list, or `undefined` when the user closed the dialog. The
 * desktop error is English IPC text, so it is logged instead of shown.
 */
export const importCustomJarAtom = Atom.fn(
  Effect.fn("importCustomJar")(
    function* () {
      const selectedPath = yield* externalCall(() =>
        desktop.dialog.open({
          filters: [
            {
              extensions: ["jar"],
              name: i18n.t("login:integrated.form.jar.dialog.filter"),
            },
          ],
          title: i18n.t("login:integrated.form.jar.dialog.title"),
        }),
      );
      if (typeof selectedPath !== "string") return undefined;
      const jar = yield* externalCall(() =>
        desktop.integratedServer.importCustomJar(selectedPath),
      );
      const jars = yield* listCustomJars;
      yield* Effect.sync(() => {
        toast.success(
          i18n.t("login:integrated.form.jar.importSuccess", {
            name: jar.originalName,
          }),
        );
      });
      return { jar, jars };
    },
    Effect.tapError((error) =>
      Console.error(error).pipe(
        Effect.andThen(
          Effect.sync(() => {
            toast.error(i18n.t("login:integrated.form.jar.importError"));
          }),
        ),
      ),
    ),
  ),
).pipe(Atom.keepAlive);

/** Removes an imported jar. A failure is logged and shown. */
export const removeCustomJarAtom = Atom.fn(
  Effect.fn("removeCustomJar")(
    function* (jarId: string) {
      yield* externalCall(() =>
        desktop.integratedServer.removeCustomJar(jarId),
      );
      return jarId;
    },
    Effect.tapError((error) =>
      Console.error(error).pipe(
        Effect.andThen(
          Effect.sync(() => {
            toast.error(i18n.t("login:integrated.form.jar.removeError"));
          }),
        ),
      ),
    ),
  ),
  { concurrent: true },
).pipe(Atom.keepAlive);

/** Stops the local server and clears downloaded Java and server files. */
export const resetIntegratedDataAtom = Atom.fn(() =>
  externalCall(() => desktop.integratedServer.resetData()).pipe(
    withProgressToast({
      loading: () => i18n.t("login:integrated.reset.loading"),
      success: () => i18n.t("login:integrated.reset.success"),
      error: () => i18n.t("login:integrated.reset.error"),
    }),
  ),
).pipe(Atom.keepAlive);

/**
 * Cancels the local server startup. A failure shows the reason, because the
 * process may still be running.
 */
/**
 * Starts the local server. The startup runs on its own fiber, so it keeps
 * running when the screen that started it unmounts.
 */
export const startIntegratedStartupAtom = Atom.fn(
  ({
    startup,
    callbacks,
  }: {
    readonly startup: IntegratedStartup;
    readonly callbacks: IntegratedStartupCallbacks;
  }) => startup.start(callbacks),
).pipe(Atom.keepAlive);

export const cancelIntegratedStartupAtom = Atom.fn(
  ({
    cancel,
    onCancelled,
  }: {
    readonly cancel: Effect.Effect<void, ExternalCallError>;
    readonly onCancelled: () => void;
  }) =>
    cancel.pipe(
      Effect.andThen(Effect.sync(onCancelled)),
      Effect.tapError((error) =>
        Effect.sync(() => {
          toast.error(i18n.t("login:integrated.cancelError"), {
            description: String(error.cause),
          });
        }),
      ),
    ),
).pipe(Atom.keepAlive);
