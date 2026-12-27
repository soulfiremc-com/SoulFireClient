import type { QueryClient } from "@tanstack/react-query";
import { Console, Effect } from "effect";
import { toast } from "sonner";
import i18n from "@/lib/i18n";
import { Atom } from "effect/reactivity";
import {
  integratedStartup,
  localServerStartTracker,
} from "@/components/launcher/integrated-startup.ts";
import { readCachedIntegratedDiagnostics } from "@/hooks/use-integrated-diagnostics.ts";
import { appRuntime, ServerTransport } from "@/lib/atom-runtime.ts";
import type { WelcomePlan } from "@/lib/welcome.ts";
import {
  applyWelcomePlan,
  type WelcomeSetupProgress,
  type WelcomeSetupStage,
} from "@/lib/welcome-setup.ts";

/**
 * Applies the welcome plan on the signed-in local server. It succeeds with
 * `undefined` without a server session. A failure is logged.
 */
export const welcomeSetupAtom = appRuntime
  .fn(
    Effect.fn("welcomeSetup")(function* (options: {
      readonly plan: WelcomePlan;
      readonly projectName: string;
      readonly progress: WelcomeSetupProgress;
      readonly onStage: (stage: WelcomeSetupStage) => void;
    }) {
      const transport = yield* (yield* ServerTransport).current;
      if (transport === null) return undefined;
      return yield* applyWelcomePlan({ transport, ...options });
    }, Effect.tapError(Console.error)),
  )
  .pipe(Atom.keepAlive);

/**
 * Stops the local server startup before the user leaves the welcome page. Keep
 * the plan on screen if the previous server cannot stop.
 */
export const stopWelcomeStartupAtom = Atom.fn(
  ({
    queryClient,
    onStopped,
  }: {
    readonly queryClient: QueryClient;
    readonly onStopped: () => void;
  }) =>
    integratedStartup.cancel.pipe(
      Effect.andThen(
        Effect.sync(() => {
          localServerStartTracker.cancel(
            readCachedIntegratedDiagnostics(queryClient),
          );
        }),
      ),
      Effect.andThen(Effect.sync(onStopped)),
      Effect.catchTag("ExternalCallError", () =>
        Effect.sync(() => {
          toast.error(i18n.t("login:integrated.cancelError"));
        }),
      ),
    ),
).pipe(Atom.keepAlive);
