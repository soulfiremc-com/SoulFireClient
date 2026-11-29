import { getIntegratedRunOptions } from "@/components/launcher/integrated-settings.ts";
import { desktop } from "@/lib/desktop.ts";
import { createIntegratedStartup } from "@/lib/integrated-startup.ts";
import { createLocalServerStartTracker } from "@/lib/local-server-analytics.ts";
import posthog, { isPostHogConfigured } from "@/lib/posthog.ts";

/**
 * The app has one local server, so all launcher screens share one startup.
 * It outlives the launcher, so a startup cannot run twice after a remount.
 */
export const integratedStartup = createIntegratedStartup({
  kill: () => desktop.integratedServer.kill(),
  run: () => {
    const options = getIntegratedRunOptions(localStorage);
    if (options === null) {
      return Promise.reject(new Error("No custom server jar is selected"));
    }
    return desktop.integratedServer.run(options);
  },
});

/** Shares the startup's lifetime, so attempt counts survive a remount. */
export const localServerStartTracker = createLocalServerStartTracker({
  capture: (event, properties) => {
    if (!isPostHogConfigured) return;
    // A successful start reloads the page, and an abandoned one closes the
    // window, so those events must leave before the page unloads.
    const unloading =
      event === "local_server_start_succeeded" ||
      event === "local_server_start_abandoned";
    posthog.capture(
      event,
      { ...properties },
      unloading ? { send_instantly: true, transport: "sendBeacon" } : undefined,
    );
  },
});
