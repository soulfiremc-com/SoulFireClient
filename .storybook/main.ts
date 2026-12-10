import { fileURLToPath } from "node:url";
import type { StorybookConfig } from "@storybook/react-vite";

const config: StorybookConfig = {
  stories: ["../src/**/*.stories.@(ts|tsx)"],
  staticDirs: ["../public"],
  addons: [
    "@storybook/addon-docs",
    "@storybook/addon-a11y",
    "@storybook/addon-themes",
    "@storybook/addon-vitest",
  ],
  typescript: {
    // Docgen needs the TypeScript compiler API, which TypeScript 7.0 lacks.
    docgenSpecifier: "@typescript/typescript6",
  },
  framework: {
    name: "@storybook/react-vite",
    options: {
      builder: {
        viteConfigPath: fileURLToPath(
          new URL("vite.config.ts", import.meta.url),
        ),
      },
    },
  },
};

export default config;
