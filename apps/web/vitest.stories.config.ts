import path from "node:path";
import { storybookTest } from "@storybook/addon-vitest/vitest-plugin";
import tailwindcss from "@tailwindcss/vite";
import { playwright } from "@vitest/browser-playwright";
import { defineConfig } from "vitest/config";
import { WIDTHS } from "./.storybook/widths";

const configDir = path.join(import.meta.dirname, ".storybook");

/** Every story, in a real browser, at each width. */
export default defineConfig({
  test: {
    projects: WIDTHS.map((width) => ({
      resolve: { tsconfigPaths: true },
      plugins: [tailwindcss(), storybookTest({ configDir })],
      // Found while a story runs, a new dependency reloads the page and fails it. Find them all first, every time.
      optimizeDeps: {
        force: true,
        entries: ["src/**/*.stories.tsx", ".storybook/preview.tsx"],
      },
      test: {
        name: `${width} px`,
        // Large tables are slow while every other check runs beside them.
        testTimeout: 60_000,
        env: { VITE_STORY_WIDTH: `${width}` },
        browser: {
          enabled: true,
          headless: true,
          screenshotFailures: false,
          provider: playwright({
            contextOptions: { timezoneId: "Europe/Stockholm", locale: "en-GB" },
          }),
          instances: [{ browser: "chromium" as const }],
        },
      },
    })),
  },
});
