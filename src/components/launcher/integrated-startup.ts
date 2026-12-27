import { Effect, Result } from "effect";
import { externalCall, ExternalCallError } from "@/lib/external-call.ts";
import {
  getIntegratedRunOptions,
  getLocalServerStartContext,
} from "@/components/launcher/integrated-settings.ts";
import { desktop } from "@/lib/desktop.ts";
import {
  createIntegratedStartup,
  type IntegratedStartupCallbacks,
} from "@/lib/integrated-startup.ts";
import {
  createLocalServerStartTracker,
  type LocalServerStartTrigger,
  type LocalServerStartTracker,
} from "@/lib/local-server-analytics.ts";
import type { QueryClient } from "@tanstack/react-query";
import { readCachedIntegratedDiagnostics } from "@/hooks/use-integrated-diagnostics";
import { captureEvent } from "@/lib/posthog.ts";

/**
 * The app has one local server, so all launcher screens share one startup.
 * It outlives the launcher, so a startup cannot run twice after a remount.
 */
export const integratedStartup = createIntegratedStartup({
  diagnostics: externalCall(() => desktop.integratedServer.getDiagnostics()),
  kill: externalCall(() => desktop.integratedServer.kill()),
  run: Effect.gen(function* () {
    const options = yield* Effect.try({
      try: () => getIntegratedRunOptions(localStorage),
      catch: (cause) =>
        ExternalCallError.make({
          message: "Failed to read launcher settings",
          cause,
        }),
    });
    if (options === null) {
      return yield* ExternalCallError.make({
        message: "No custom server jar is selected",
        cause: options,
      });
    }
    return yield* externalCall(() => desktop.integratedServer.run(options));
  }),
});

/** Shares the startup's lifetime, so attempt counts survive a remount. */
export const localServerStartTracker = createLocalServerStartTracker({
  capture: (event, properties) => {
    // A successful start reloads the page, and an abandoned one closes the
    // window, so those events must leave before the page unloads.
    const unloading =
      event === "local_server_start_succeeded" ||
      event === "local_server_start_abandoned";
    captureEvent(
      event,
      properties,
      unloading ? { send_instantly: true, transport: "sendBeacon" } : undefined,
    );
  },
});

/** Only the controller that claimed the attempt can start or finish its event. */
export function trackedStartup(
  tracker: LocalServerStartTracker,
  trigger: LocalServerStartTrigger,
  queryClient: QueryClient,
  { onError, onReady }: Pick<IntegratedStartupCallbacks, "onError" | "onReady">,
): IntegratedStartupCallbacks {
  return {
    onStart: () => {
      const context = Result.try(() =>
        getLocalServerStartContext(localStorage),
      );
      tracker.begin(
        trigger,
        Result.isSuccess(context)
          ? context.success
          : {
              jar_source: "unavailable",
              custom_jvm_args: false,
            },
      );
    },
    onReady,
    onSignedIn: () => {
      tracker.succeed(readCachedIntegratedDiagnostics(queryClient));
    },
    onError: (failure) => {
      tracker.fail(failure);
      onError(failure);
    },
  };
}
