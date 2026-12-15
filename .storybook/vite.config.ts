import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import svgr from "vite-plugin-svgr";
import { version } from "../package.json";

const namespaces = readdirSync(new URL("../locales/en-US", import.meta.url))
  .filter((name) => name.endsWith(".json"))
  .map((name) => name.slice(0, -5));

// Keep Electron, route generation, and application devtools out of Storybook.
export default defineConfig({
  optimizeDeps: {
    include: [
      "@base-ui/react/popover",
      "@base-ui/react/scroll-area",
      "@dnd-kit/core",
      "@dnd-kit/modifiers",
      "@dnd-kit/sortable",
      "@dnd-kit/utilities",
      "@xyflow/react",
      "react-dom",
      "shiki/core",
      "shiki/engine/javascript",
      "shiki/langs/typescript.mjs",
      "shiki/langs/python.mjs",
      "shiki/langs/shellscript.mjs",
      "shiki/langs/powershell.mjs",
      "shiki/themes/github-light-high-contrast.mjs",
      "shiki/themes/github-dark-high-contrast.mjs",
      "use-stick-to-bottom",
    ],
  },
  plugins: [svgr()],
  resolve: {
    alias: [
      // The committed `.env` points PostHog at production. Stories get a
      // client that never starts, so they send no events and fetch no flags.
      {
        find: /^@\/lib\/posthog(?:\.ts)?$/u,
        replacement: fileURLToPath(
          new URL("../src/stories-support/posthog.ts", import.meta.url),
        ),
      },
      {
        find: "@",
        replacement: fileURLToPath(new URL("../src", import.meta.url)),
      },
    ],
  },
  define: {
    APP_VERSION: JSON.stringify(version),
    APP_ENVIRONMENT: JSON.stringify("development"),
    APP_LOCALES: JSON.stringify("en-US"),
    APP_NAMESPACES: JSON.stringify(namespaces.join(",")),
  },
});
