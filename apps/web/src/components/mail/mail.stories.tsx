import { HttpResponse, http } from "msw";
import { screen, userEvent, waitFor } from "storybook/test";
import preview from "#.storybook/preview";
import {
  conversation,
  designed,
  everyday,
  found,
  gmail,
  icloud,
  letter,
  letters,
  long,
  mailbox,
  newsletter,
  outgoing,
  post,
  stubborn,
  trip,
} from "./examples";
import { MailConnectDialog } from "./mail-connect-dialog";
import { MailPage } from "./mail-page";

const meta = preview.meta({
  component: MailPage,
  parameters: { flush: true },
  render: () => (
    <main className="h-screen bg-surface">
      <MailPage />
    </main>
  ),
});

export const Inbox = meta.story({
  beforeEach: ({ msw }) =>
    msw.use(...mailbox([gmail, icloud], [...everyday, long])),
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

/** Only the page scrolls, whatever a mail's own rules say. */
export const HardToFit = meta.story({
  beforeEach: ({ msw }) =>
    msw.use(...mailbox([gmail, icloud], everyday, stubborn)),
  play: async ({ canvas }) => {
    await userEvent.click(await canvas.findByText(trip.subject));
    await waitFor(
      async () => {
        const frames =
          await canvas.findAllByTitle<HTMLIFrameElement>("The mail's text");
        if (frames.length !== stubborn.messages.length)
          throw new Error(`${frames.length} mails are open`);
        for (const [i, frame] of frames.entries()) {
          const page = frame.contentDocument?.documentElement;
          const view = frame.contentWindow;
          if (!page || !view) throw new Error(`Mail ${i} isn't there`);
          for (const box of [page, ...page.querySelectorAll("body *")])
            if (
              box.scrollHeight > box.clientHeight + 1 &&
              (box === page ||
                /auto|scroll/.test(view.getComputedStyle(box).overflowY))
            )
              throw new Error(`Mail ${i} scrolls down by itself`);
          if (page.scrollWidth > page.clientWidth + 1)
            throw new Error(`Mail ${i} scrolls sideways`);
        }
        if ((frames.at(-1)?.clientHeight ?? 0) > 100)
          throw new Error("Mail 5 has room left under it");
        const [blue, dark] = frames.map((f) => f.contentDocument);
        if (blue?.documentElement.style.background !== "rgb(0, 59, 149)")
          throw new Error("White shows round the blue mail");
        if (getComputedStyle(frames[0]).borderRadius !== "0px")
          throw new Error("White shows in the round corners");
        const words = dark?.querySelector("p");
        if (
          !words ||
          /scheme:\s*dark/.test(dark?.documentElement.innerHTML ?? "") ||
          dark?.defaultView?.getComputedStyle(words).color !== "rgb(34, 34, 34)"
        )
          throw new Error("The words are made for a dark screen");
      },
      { timeout: 5000 },
    );
  },
});

export const ReadingLetters = meta.story({
  beforeEach: ({ msw }) =>
    msw.use(...mailbox([gmail, icloud], [...everyday, long], letters)),
  play: async ({ canvas }) => {
    await userEvent.click(await canvas.findByText(trip.subject));
    await canvas.findByText("Show 4 earlier mails");
  },
});
export const ReadingNewsletter = meta.story({
  beforeEach: ({ msw }) =>
    msw.use(
      ...mailbox([gmail, icloud], everyday, {
        ...conversation,
        subject: newsletter.subject,
        messages: [
          {
            ...designed,
            sender: newsletter.people[0],
            cc: [],
            attachments: [],
          },
        ],
      }),
    ),
  play: async ({ canvas }) => {
    await userEvent.click(await canvas.findByText(newsletter.subject));
    await canvas.findByText("Show pictures");
  },
});
export const OneAtATime = meta.story({
  beforeEach: Inbox.input.beforeEach,
  play: async ({ canvas }) => {
    // Hidden where there is no room for both anyway.
    await canvas.findByText(trip.subject);
    const beside = canvas.queryByRole("button", {
      name: "Read beside the list",
    });
    if (beside?.getAttribute("aria-pressed") === "true")
      await userEvent.click(beside);
  },
});
const failing = (path: string) =>
  http.get(`*${path}`, () =>
    HttpResponse.json({ detail: "Something broke" }, { status: 500 }),
  );
export const CouldNotOpen = meta.story({
  beforeEach: ({ msw }) =>
    msw.use(
      failing("/v1/mail/threads/:id"),
      ...mailbox([gmail, icloud], everyday),
    ),
  play: async ({ canvas }) => {
    await userEvent.click(await canvas.findByText(trip.subject));
    await canvas.findByText("Couldn't open the mail");
  },
});
export const CouldNotLoad = meta.story({
  beforeEach: ({ msw }) =>
    msw.use(failing("/v1/mail/threads"), ...mailbox([gmail, icloud])),
  play: async ({ canvas }) =>
    void (await canvas.findByText("Couldn't load the mail")),
});
export const NothingHere = meta.story({
  beforeEach: ({ msw }) => msw.use(...mailbox([gmail, icloud])),
  play: async ({ canvas }) => void (await canvas.findByText("Nothing here")),
});
export const ChangingView = meta.story({
  beforeEach: Inbox.input.beforeEach,
  play: async ({ canvas }) => {
    // A phone has the folders in a menu, a wide screen only the settings.
    await userEvent.click(
      await canvas.findByRole("button", { name: /change view|Mail settings/ }),
    );
    await screen.findByText("Connect another account");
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
    await userEvent.type(await canvas.findByRole("searchbox"), "cabin");
    await canvas.findByText(trip.subject, undefined, { timeout: 4000 });
  },
});

export const NothingConnected = meta.story({
  beforeEach: ({ msw }) => msw.use(...mailbox([])),
  play: async ({ canvas }) =>
    void (await canvas.findByText("Connect your mail")),
});

const LONG_NAME = "Someone With A Rather Long Name Indeed";
export const Answering = meta.story({
  beforeEach: Inbox.input.beforeEach,
  play: async ({ canvas }) => {
    await userEvent.click(await canvas.findByText(trip.subject));
    await userEvent.click(
      await canvas.findByRole("button", { name: "Reply all" }),
    );
    await userEvent.type(
      await canvas.findByLabelText("Text"),
      "Yes, bring them",
    );
  },
});
export const WritingNew = meta.story({
  beforeEach: Inbox.input.beforeEach,
  play: async ({ canvas }) => {
    await userEvent.click(
      await canvas.findByRole("button", { name: "New mail" }),
    );
    const to = await canvas.findByRole("combobox", { name: "To" });
    await userEvent.type(
      to,
      `${"unbroken".repeat(7)}@example.com,${LONG_NAME} <long@example.com>,`,
    );
    await userEvent.type(to, "rob");
    await canvas.findByRole("option", { name: /robert/ });
  },
});
export const Forwarding = meta.story({
  beforeEach: ({ msw }) =>
    msw.use(
      ...mailbox([gmail], [trip]),
      post("/v1/mail/files", {
        id: "x1",
        name: "Map to the cabin.pdf",
        content_type: "application/pdf",
        size: 96_000,
      }),
    ),
  play: async ({ canvas }) => {
    await userEvent.click(await canvas.findByText(trip.subject));
    await userEvent.click(
      (await canvas.findAllByRole("button", { name: "Forward" })).at(
        -1,
      ) as HTMLElement,
    );
    await userEvent.upload(await canvas.findByLabelText("Files to attach"), [
      new File(["x"], "Map to the cabin.pdf"),
    ]);
    await canvas.findByText(/Map to the cabin/);
  },
});
export const Unsent = meta.story({
  beforeEach: ({ msw }) =>
    msw.use(
      ...mailbox([gmail], [trip], undefined, [
        outgoing,
        { ...outgoing, id: "o2", status: "sending" },
        {
          ...outgoing,
          id: "o3",
          seconds_left: 240,
          error: "Gmail didn't answer",
        },
        {
          ...outgoing,
          id: "o4",
          status: "failed",
          to: long.people.map((p) => ({ ...p, address: p.address ?? "" })),
          error: `Gmail refused: ${"no such user ".repeat(8)}`,
        },
        {
          ...outgoing,
          id: "o5",
          status: "unsure",
          error: "The connection to iCloud broke while it was being sent",
        },
      ]),
    ),
  play: async ({ canvas }) => void (await canvas.findByText("It was sent")),
});
export const MoreToDo = meta.story({
  beforeEach: Inbox.input.beforeEach,
  play: async ({ canvas }) => {
    await userEvent.click(await canvas.findByText(trip.subject));
    await userEvent.click(await canvas.findByRole("button", { name: "More" }));
    await screen.findByText("Mark as spam");
  },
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
