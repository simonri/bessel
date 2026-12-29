import { screen, userEvent, waitFor } from "storybook/test";
import preview from "#.storybook/preview";
import {
  conversation,
  designed,
  found,
  gmail,
  icloud,
  letter,
  long,
  mailbox,
  newsletter,
  post,
  trip,
} from "./examples";
import { MailConnectDialog } from "./mail-connect-dialog";
import { MailPage } from "./mail-page";

const meta = preview.meta({
  component: MailPage,
  parameters: { flush: true },
  render: () => (
    <main className="h-screen">
      <MailPage />
    </main>
  ),
});

export const Inbox = meta.story({
  beforeEach: ({ msw }) =>
    msw.use(...mailbox([gmail, icloud], [trip, newsletter, long])),
  play: async ({ canvas }) => void (await canvas.findByText(trip.subject)),
});

export const Reading = meta.story({
  beforeEach: Inbox.input.beforeEach,
  play: async ({ canvas }) => {
    await userEvent.click(await canvas.findByText(trip.subject));
    await canvas.findByText("Show pictures");
    const frame =
      await canvas.findByTitle<HTMLIFrameElement>("The mail's text");
    // As tall as the mail, so it has no scroll bar of its own.
    await waitFor(() => {
      const body = frame.contentDocument?.body.getBoundingClientRect();
      if (!body || Math.abs(body.height - frame.clientHeight) > 2)
        throw new Error("The frame isn't as tall as the mail");
    });
  },
});

export const PlainAndUnreachable = meta.story({
  beforeEach: ({ msw }) =>
    msw.use(
      ...mailbox([gmail], [long], {
        ...conversation,
        subject: long.subject,
        messages: [
          { ...letter, sender: long.people[0], unread: true },
          {
            ...designed,
            html: null,
            text: "",
            has_remote_pictures: false,
            attachments: [],
            missing: "iCloud Mail didn't answer. Try again in a moment.",
          },
        ],
      }),
    ),
  play: async ({ canvas }) => {
    await userEvent.click(
      await canvas.findByRole("button", { name: /Re: Re/ }),
    );
    await canvas.findByText("Try again");
  },
});

export const NeedsAttention = meta.story({
  beforeEach: ({ msw }) =>
    msw.use(
      ...mailbox(
        [
          { ...gmail, fetching: true, message_count: 350 },
          {
            ...icloud,
            needs_reconnect: true,
            error: "iCloud no longer accepts the app-specific password",
          },
          {
            ...icloud,
            id: "a3",
            email: "other@icloud.com",
            error: "iCloud Mail didn't answer",
          },
        ],
        [newsletter],
      ),
    ),
  play: async ({ canvas }) => void (await canvas.findByText("Connect again")),
});

export const Searching = meta.story({
  beforeEach: ({ msw }) =>
    msw.use(
      ...mailbox([gmail], [newsletter]),
      post("/v1/mail/search", { threads: [trip], failed: ["sam@icloud.com"] }),
    ),
  play: async ({ canvas }) => {
    await userEvent.type(
      await canvas.findByLabelText("Search all mail"),
      "cabin",
    );
    await canvas.findByText(trip.subject, undefined, { timeout: 4000 });
  },
});

export const NothingConnected = meta.story({
  beforeEach: ({ msw }) => msw.use(...mailbox([])),
  play: async ({ canvas }) =>
    void (await canvas.findByText("Connect your mail")),
});

const dialog = () => <MailConnectDialog open onOpenChange={() => {}} />;
const typed = async (address: string) => {
  await userEvent.type(await screen.findByLabelText("Address"), address);
  await userEvent.click(screen.getByText("Continue"));
};
const finding = (answer: Parameters<typeof found>[0]) =>
  [...mailbox([]), post("/v1/mail/detect", found(answer))] as const;

export const ConnectAddress = meta.story({
  render: dialog,
  beforeEach: ({ msw }) => msw.use(...mailbox([])),
  play: async () => void (await screen.findByLabelText("Address")),
});
export const ConnectGmail = meta.story({
  render: dialog,
  beforeEach: ({ msw }) =>
    msw.use(...finding({ provider: "google", name: "Google" })),
  play: async () => {
    await typed("sam@gmail.com");
    await screen.findByText("Continue to Google");
  },
});
export const ConnectICloudOnOwnDomain = meta.story({
  render: dialog,
  beforeEach: ({ msw }) => msw.use(...finding({ needs_apple_address: true })),
  play: async () => {
    await typed("sam@family.example.com");
    await screen.findByLabelText("Your @icloud.com address");
  },
});
export const NotSupportedYet = meta.story({
  render: dialog,
  beforeEach: ({ msw }) =>
    msw.use(...finding({ provider: null, name: "Outlook" })),
  play: async () => {
    await typed("sam@office.example.com");
    await screen.findByText(/which Bessel can't read yet/);
  },
});
