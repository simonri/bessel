import { screen } from "storybook/test";
import preview from "#.storybook/preview";
import { pageIsReady } from "#.storybook/ready";
import { wholeApi } from "#.storybook/schema-api";
import { WindowManager } from "@/components/canvas/window-manager";
import { WorkspaceTemplatesProvider } from "@/hooks/use-workspace-templates";
import { AppShell } from "./app-shell";

const meta = preview.meta({
  component: AppShell,
  parameters: { flush: true },
  decorators: [
    (Story) => (
      <WindowManager>
        <WorkspaceTemplatesProvider>
          <Story />
        </WorkspaceTemplatesProvider>
      </WindowManager>
    ),
  ],
  beforeEach: ({ msw }) => msw.use(...wholeApi("filled")),
  play: pageIsReady,
});

export const Today = meta.story();

export const NewAccount = meta.story({
  beforeEach: ({ msw }) => msw.use(...wholeApi("empty")),
});

export const Search = meta.story({
  play: async ({ userEvent }) => {
    await pageIsReady();
    await userEvent.keyboard("{Control>}k{/Control}");
    await screen.findByRole("dialog");
    await pageIsReady();
  },
});

export const Shortcuts = meta.story({
  play: async ({ userEvent }) => {
    await pageIsReady();
    await userEvent.keyboard("?");
    await screen.findByRole("dialog");
  },
});

export const MenuOpen = meta.story({
  play: async ({ canvas, userEvent }) => {
    await pageIsReady();
    // On a computer the menu is always there, without a button for it.
    const toggle = canvas.queryByRole("button", { name: /menu|navigation/i });
    if (toggle) await userEvent.click(toggle);
    await canvas.findAllByText("Recipes");
  },
});
