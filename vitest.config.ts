import { fileURLToPath } from "node:url";
import { storybookTest } from "@storybook/addon-vitest/vitest-plugin";
import { playwright } from "@vitest/browser-playwright";
import { defineConfig, mergeConfig } from "vitest/config";
import storybookViteConfig from "./.storybook/vite.config";

export default mergeConfig(
  storybookViteConfig,
  defineConfig({
    test: {
      browser: {
        enabled: true,
        headless: true,
        provider: playwright(),
        instances: [{ browser: "chromium" }],
      },
      projects: [
        {
          extends: true,
          test: {
            name: "browser",
            include: ["src/tests/**/*.browser.ts"],
          },
        },
        {
          extends: true,
          plugins: [
            storybookTest({
              configDir: fileURLToPath(new URL(".storybook", import.meta.url)),
              storybookScript: "bun run storybook --no-open",
            }),
          ],
          test: {
            name: "storybook",
            // Storybook 11 turns these off unless the config opts in. The
            // touch stories need CDP, which needs both.
            api: { allowExec: true, allowWrite: true },
          },
        },
      ],
    },
  }),
);
