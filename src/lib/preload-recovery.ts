import { Result } from "effect";

interface RecoveryBrowser {
  navigator: Pick<Navigator, "onLine">;
  sessionStorage: Pick<Storage, "getItem" | "setItem">;
  location: Pick<Location, "reload">;
}

const key = "preload-error-reload";

export function recoverStartupChunk(event: Event) {
  recoverPreload(event, globalThis);
}

// Vite also dispatches preload errors when evaluating a module fails. Reloading
// cannot fix those errors and would hide the original failure.
export function recoverPreload(event: Event, browser: RecoveryBrowser) {
  if (
    !browser.navigator.onLine ||
    !("payload" in event) ||
    !(event.payload instanceof Error) ||
    !/^(?:Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|Unable to preload CSS for )/iu.test(
      event.payload.message,
    )
  )
    return;

  const recovery = Result.try(() => {
    const storage = browser.sessionStorage;
    // Unlike a periodic cooldown, a per-tab guard also stops slow reload loops.
    if (storage.getItem(key) !== null) return false;
    storage.setItem(key, "1");
    if (storage.getItem(key) !== "1") return false;
    browser.location.reload();
    return true;
  });
  // Vite resolves a cancelled import as undefined. Keep the error visible if
  // storage or navigation failed.
  if (Result.isSuccess(recovery) && recovery.success) event.preventDefault();
}
