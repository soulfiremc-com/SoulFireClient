/** PostHog flag that splits new desktop users between welcome and launcher. */
export const WELCOME_FLAG = "welcome-page";

export const WELCOME_FLAG_TIMEOUT_MS = 1500;

/** The parts of the PostHog client this check uses. */
export interface FlagClient {
  readonly getFeatureFlag: (key: string) => string | boolean | undefined;
  readonly onFeatureFlags: (callback: () => void) => () => void;
}

/** Resolves once flags load, or after the timeout. */
function waitForFlags(client: FlagClient, timeoutMs: number) {
  return new Promise<void>((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      // Loaded flags call back before onFeatureFlags returns.
      queueMicrotask(() => {
        unsubscribe();
      });
      resolve();
    };
    const timer = setTimeout(finish, timeoutMs);
    const unsubscribe = client.onFeatureFlags(finish);
  });
}

/**
 * Returns whether a new user gets the welcome page. Only the "control"
 * variant keeps the launcher. Missing analytics, rejected cookies, or slow
 * flags fall back to the welcome page, so the experiment never delays a
 * first start for longer than the timeout.
 */
export async function resolveWelcomeVariant(
  client: FlagClient | null,
  timeoutMs = WELCOME_FLAG_TIMEOUT_MS,
): Promise<"welcome" | "launcher"> {
  if (client === null) return "welcome";
  // Reading the flag also records the exposure for the experiment.
  const read = () => {
    try {
      return client.getFeatureFlag(WELCOME_FLAG);
    } catch {
      return undefined;
    }
  };

  let value = read();
  if (value === undefined) {
    await waitForFlags(client, timeoutMs);
    value = read();
  }
  return value === "control" ? "launcher" : "welcome";
}
