import { recoverStartupChunk } from "@/lib/preload-recovery";

if (import.meta.env.PROD && location.protocol === "https:") {
  globalThis.addEventListener("vite:preloadError", recoverStartupChunk);
}

// Keep the application graph on its canonical URL when a self-hosted proxy
// adds a cache-busting query to the HTML entry script.
void import("./index.tsx");
