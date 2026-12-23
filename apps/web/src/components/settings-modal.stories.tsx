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
