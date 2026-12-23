import { defineMain } from "@storybook/tanstack-react/node";

export default defineMain({
  framework: "@storybook/tanstack-react",
  stories: ["../src/**/*.stories.tsx"],
  staticDirs: ["../public", "./public"],
  addons: ["@storybook/addon-vitest", "@storybook/addon-a11y"],
  core: {
    disableTelemetry: true,
    // For opening it from a phone over Tailscale.
    allowedHosts: [".ts.net"],
  },
  // Live updates then use the address the page was opened at, not Storybook's own port.
  viteFinal: ({ server, ...config }) => ({
    ...config,
    server: {
      ...server,
      ws:
        typeof server?.ws === "object"
          ? { ...server.ws, port: undefined }
          : server?.ws,
    },
  }),
  // The default reads types through the compiler API, which TypeScript 7 lacks.
  typescript: { reactDocgen: "react-docgen" },
});
