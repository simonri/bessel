import { expect } from "storybook/test";
import preview from "#.storybook/preview";
import { pageIsReady } from "#.storybook/ready";
import { wholeApi } from "#.storybook/schema-api";
import { SettingsDialogProvider } from "@/components/settings-dialog";
import { ContactsPage } from "./contacts-page";

const meta = preview.meta({
  component: ContactsPage,
  decorators: [
    (Story) => (
      <SettingsDialogProvider>
        <div className="flex h-screen flex-col p-4">
          <Story />
        </div>
      </SettingsDialogProvider>
    ),
  ],
  parameters: { flush: true },
  beforeEach: ({ msw }) => msw.use(...wholeApi("filled")),
});

/** On a phone the person takes the list's place, with a way back to it. */
export const PersonOpen = meta.story({
  play: async ({ canvas, userEvent }) => {
    await pageIsReady();
    const search = canvas.getByLabelText("Search people");
    const person = () =>
      canvas.getAllByRole("button", { name: /Morning walk/ }).at(-1);
    await userEvent.click(person() as HTMLElement);
    await pageIsReady();
    if (window.innerWidth >= 640) {
      await expect(search).toBeVisible();
      return;
    }
    await expect(search).not.toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "All people" }));
    await expect(search).toBeVisible();
    await userEvent.click(person() as HTMLElement);
    await pageIsReady();
  },
});
