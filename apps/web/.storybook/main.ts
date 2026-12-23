import { defineMain } from "@storybook/tanstack-react/node";

export default defineMain({
  framework: "@storybook/tanstack-react",
  stories: ["../src/**/*.stories.tsx"],
  staticDirs: ["../public", "./public"],
  addons: ["@storybook/addon-vitest", "@storybook/addon-a11y"],
  core: { disableTelemetry: true },
  // The default reads types through the compiler API, which TypeScript 7 lacks.
  typescript: { reactDocgen: "react-docgen" },
});
