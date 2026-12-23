import "./fonts.css";
import "./map.css";
import "../src/styles.css";
import { Toaster } from "@bessel/ui/components/sonner";
import { TooltipProvider } from "@bessel/ui/components/tooltip";
import addonA11y from "@storybook/addon-a11y";
import { definePreview } from "@storybook/tanstack-react";
import { QueryClientProvider } from "@tanstack/react-query";
import MockDate from "mockdate";
import { setupWorker } from "msw/browser";
import addonMsw from "msw-storybook-addon";
import { useState } from "react";
import { SettingsProvider } from "@/hooks/use-settings";
import { client } from "@/lib/client";
import { makeQueryClient } from "@/providers/react-query";
import { findBrokenPictures, findOverflow } from "./overflow";
import { HEIGHT, WIDTHS } from "./widths";

declare module "storybook/internal/csf" {
  interface Parameters {
    /** For a story that shows the overflow check works: it must stick out on screens narrower than this. */
    sticksOutBelow?: number;
    /** For a whole page that brings its own margins. */
    flush?: boolean;
  }
}

/** Monday morning. Every story sees the same moment, so dates never change what it shows. */
const NOW = new Date("2026-10-05T09:30:00+02:00");

/** Set by vitest.stories.config.ts. The addon falls back to 1200 px without a word when it doesn't know a width. */
const testedWidth = Number(import.meta.env.VITE_STORY_WIDTH) || null;

// Nobody answers here, so a request a story forgot to mock can't reach a real API.
client.setConfig({ baseUrl: "https://api.invalid" });

const unanswered: string[] = [];

function StoryQueryClient({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(() => {
    const client = makeQueryClient();
    const { queries } = client.getDefaultOptions();
    client.setDefaultOptions({ queries: { ...queries, retry: false } });
    return client;
  });
  return (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
}

export default definePreview({
  addons: [
    addonA11y(),
    addonMsw(async () => {
      const worker = setupWorker();
      await worker.start({
        quiet: true,
        onUnhandledRequest(request, print) {
          const { origin, pathname } = new URL(request.url);
          if (origin === location.origin) return;
          unanswered.push(`${request.method} ${origin}${pathname}`);
          print.error();
        },
      });
      return worker;
    }),
  ],
  initialGlobals: { viewport: { value: `w${testedWidth ?? 1280}` } },
  parameters: {
    layout: "fullscreen",
    viewport: {
      options: Object.fromEntries(
        WIDTHS.map((width) => [
          `w${width}`,
          {
            name: `${width} px`,
            styles: { width: `${width}px`, height: `${HEIGHT}px` },
          },
        ]),
      ),
    },
    // One width is enough, and the check is slow. Colours only warn, for whoever has Storybook open.
    a11y: {
      test: !testedWidth ? "todo" : testedWidth === 1280 ? "error" : "off",
      config: {
        rules: [
          { id: "color-contrast", enabled: !testedWidth },
          { id: "link-in-text-block", enabled: !testedWidth },
          // Chromium lets the keyboard into a scrolling box by itself.
          { id: "scrollable-region-focusable", enabled: false },
          // "Apr" said as "April", or "9+" as the real number, is meant to differ.
          { id: "label-content-name-mismatch", enabled: false },
          // The page around a component decides its heading level.
          { id: "heading-order", enabled: false },
        ],
      },
    },
  },
  decorators: [
    (Story, { parameters }) => (
      <StoryQueryClient>
        <SettingsProvider>
          <TooltipProvider>
            <div className={parameters.flush ? undefined : "p-4"}>
              <Story />
            </div>
            <Toaster />
          </TooltipProvider>
        </SettingsProvider>
      </StoryQueryClient>
    ),
  ],
  beforeEach() {
    document.documentElement.classList.add("dark", "font-sans");
    localStorage.clear();
    unanswered.length = 0;
    MockDate.set(NOW);
    return () => MockDate.reset();
  },
  async afterEach({ parameters }) {
    if (testedWidth && window.innerWidth !== testedWidth) {
      throw new Error(
        `The story ran at ${window.innerWidth} px, not at ${testedWidth}.`,
      );
    }
    const overflow = await findOverflow();
    if (unanswered.length > 0) {
      throw new Error(`No mocked answer for ${unanswered.join(", ")}`);
    }
    const broken = findBrokenPictures();
    if (testedWidth && broken.length > 0) {
      throw new Error(`Broken picture: ${[...new Set(broken)].join(", ")}`);
    }
    const mustStickOut = window.innerWidth < (parameters.sticksOutBelow ?? 0);
    if (mustStickOut && overflow.length === 0) {
      throw new Error("This sticks out, but the overflow check missed it.");
    }
    if (!mustStickOut && overflow.length > 0) {
      const message = `Doesn't fit at ${window.innerWidth} px: ${overflow.slice(0, 6).join("; ")}`;
      if (testedWidth) throw new Error(message);
      // Storybook would show the error in place of the component someone opened to look at.
      console.error(message);
    }
  },
});
