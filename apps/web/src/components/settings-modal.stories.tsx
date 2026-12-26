import { expect, within } from "storybook/test";
import preview from "#.storybook/preview";
import { pageIsReady } from "#.storybook/ready";
import { wholeApi } from "#.storybook/schema-api";
import { WindowManager } from "@/components/canvas/window-manager";
import { SettingsDialogProvider } from "@/components/settings-dialog";
import { SettingsModal } from "./settings-modal";

const meta = preview.meta({
  component: SettingsModal,
  args: {
    open: true,
    page: "dashboard",
    integrationsTab: "connected",
    onIntegrationsTabChange: () => {},
    onPageChange: () => {},
    onClose: () => {},
  },
  decorators: [
    (Story) => (
      <WindowManager>
        <SettingsDialogProvider>
          <Story />
        </SettingsDialogProvider>
      </WindowManager>
    ),
  ],
  beforeEach: ({ msw }) => msw.use(...wholeApi("filled")),
  play: pageIsReady,
});

export const Dashboard = meta.story();
export const Pages = meta.story({ args: { page: "pages" } });
export const Connected = meta.story({ args: { page: "integrations" } });
export const AddConnection = meta.story({
  args: { page: "integrations", integrationsTab: "add" },
});
export const NothingConnected = meta.story({
  args: { page: "integrations" },
  beforeEach: ({ msw }) => msw.use(...wholeApi("empty")),
});
export const Claude = meta.story({ args: { page: "claude" } });
export const EarlierVersionsOfANote = meta.story({
  args: { page: "claude" },
  play: async ({ canvasElement, userEvent }) => {
    await pageIsReady();
    const page = within(canvasElement.ownerDocument.body);
    await userEvent.click(
      (await page.findAllByRole("button", { name: /Updated/ }))[0],
    );
    await userEvent.click(
      await page.findByRole("button", { name: "Earlier versions" }),
    );
    await userEvent.click(
      (await page.findAllByRole("button", { name: /\d{4}, \d\d:\d\d$/ }))[0],
    );
    await expect(
      await page.findByRole("button", { name: /^Put back/ }),
    ).toBeVisible();
  },
});
