import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { defineConfig } from "vite-plus";

const apiSchema = createHash("sha256")
  .update(
    readFileSync(
      path.join(import.meta.dirname, "../../packages/client/src/types.gen.ts"),
    ),
  )
  .digest("hex")
  .slice(0, 16);

const config = defineConfig({
  // Which answers kept on a device (src/lib/kept-queries.ts) still fit the app.
  define: { __API_SCHEMA__: JSON.stringify(apiSchema) },
  resolve: {
    tsconfigPaths: true,
  },
  // For opening the dev server from a phone over Tailscale (src/lib/tailnet.ts).
  server: {
    allowedHosts: [".ts.net"],
    proxy: { "/v1": { target: "http://127.0.0.1:8100", ws: true } },
  },
  build: {
    ssr: false,
    rolldownOptions: {
      output: {
        // React and the login library load on every page and rarely change;
        // in their own chunks they stay cached across app releases.
        codeSplitting: {
          groups: [
            {
              name: "react",
              test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/,
            },
            { name: "auth0", test: /node_modules[\\/]@auth0[\\/]/ },
          ],
        },
      },
    },
  },
  test: { setupFiles: "./src/test-setup.ts", testTimeout: 60_000 },
  plugins: [
    tailwindcss(),
    tanstackStart({
      spa: {
        enabled: true,
        prerender: {
          outputPath: "/index.html",
          crawlLinks: true,
        },
      },
    }),
    viteReact(),
  ],
});

export default config;
