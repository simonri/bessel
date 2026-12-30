// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  conversation,
  designed,
  gmail,
  icloud,
  letter,
  newsletter,
  outgoing,
  trip,
} from "./examples";

const api = vi.hoisted(() => ({
  accounts: [] as unknown[],
  pictures: false,
  settings: vi.fn(),
  threads: [] as unknown[],
  thread: null as unknown,
  known: [] as unknown[],
  list: vi.fn(),
  opened: vi.fn(),
  check: vi.fn(),
  search: vi.fn(),
  mark: vi.fn(),
  older: vi.fn(),
  detect: vi.fn(),
  icloud: vi.fn(),
  google: vi.fn(),
  move: vi.fn(),
  putBack: vi.fn(),
  send: vi.fn(),
  takeBack: vi.fn(),
  upload: vi.fn(),
  forget: vi.fn(),
  outgoing: [] as unknown[],
  found: [] as unknown[],
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}));

vi.mock("sonner", () => ({ toast: api.toast }));
vi.mock("@/lib/client", () => ({
  client: {},
  IDEMPOTENCY_HEADER: "Idempotency-Key",
}));
vi.mock("#.storybook/api", () => ({ answer: vi.fn() }));
vi.mock("@/components/calendar/use-calendar-data", () => ({
  useCalendarAccounts: () => ({ accounts: api.known }),
}));
vi.mock("@bessel/client", () => ({
  listMailAccountsQueryKey: () => ["accounts"],
  listMailAccountsOptions: () => ({
    queryKey: ["accounts"],
    queryFn: async () => ({
      // New objects every time, as from the server.
      accounts: structuredClone(api.accounts),
      show_pictures: api.pictures,
    }),
  }),
  listMailThreadsQueryKey: ({ query }: { query?: unknown }) =>
    query ? ["threads", query] : ["threads"],
  listMailThreads: async ({ query }: { query: unknown }) => {
    api.list(query);
    return { data: { threads: api.threads, next_cursor: null } };
  },
  getMailThreadQueryKey: ({ path }: { path: { thread_id: string } }) => [
    "thread",
    path.thread_id,
  ],
  moveMailThreadMutation: () => ({ mutationFn: api.move }),
  putMailBackMutation: () => ({ mutationFn: api.putBack }),
  sendMail: api.send,
  uploadMailFile: api.upload,
  deleteMailFileMutation: () => ({ mutationFn: api.forget }),
  takeBackMailMutation: () => ({ mutationFn: api.takeBack }),
  listOutgoingMailQueryKey: () => ["outgoing"],
  listOutgoingMailOptions: () => ({
    queryKey: ["outgoing"],
    queryFn: async () => ({ outgoing: structuredClone(api.outgoing) }),
  }),
  findMailRecipientsOptions: ({ query }: { query: { search: string } }) => ({
    queryKey: ["people", query.search],
    queryFn: async () => ({ people: api.found }),
  }),
  getMailThreadOptions: ({ path }: { path: { thread_id: string } }) => ({
    queryKey: ["thread", path.thread_id],
    queryFn: async () => {
      api.opened(path.thread_id);
      return api.thread;
    },
  }),
  checkMail: api.check,
  searchMail: api.search,
  changeMailSettingsMutation: () => ({ mutationFn: api.settings }),
  updateMailThreadMutation: () => ({ mutationFn: api.mark }),
  fetchOlderMailMutation: () => ({ mutationFn: api.older }),
  detectMailProvider: api.detect,
  connectMailIcloud: api.icloud,
  startMailGoogleConnect: api.google,
  downloadMailAttachment: vi.fn(),
}));

const { MailConnectDialog } = await import("./mail-connect-dialog");
const { MailPage } = await import("./mail-page");
const { mergeThreads } = await import("./use-mail");

const checking = (...ids: string[]) => ({
  data: { asked_at: new Date(), account_ids: ids },
});
function open() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <MailPage />
    </QueryClientProvider>,
  );
  return queryClient;
}
/** Calls and answers arrive a moment later, so checking that nothing came needs the wait too. */
const settled = () => act(() => new Promise((done) => setTimeout(done, 20)));
const row = (subject: string) =>
  screen.findByRole("button", { name: new RegExp(subject) });

beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.resetAllMocks();
  api.accounts = [gmail, icloud];
  api.threads = [trip, newsletter];
  api.thread = conversation;
  api.pictures = false;
  api.settings.mockImplementation(async ({ body }) => {
    api.pictures = body.show_pictures;
  });
  api.known = [];
  api.outgoing = [];
  api.found = [];
  localStorage.clear();
  api.send.mockResolvedValue({ data: {} });
  api.upload.mockImplementation(async ({ body }) => ({
    data: {
      id: `id of ${body.file.name}`,
      name: body.file.name,
      content_type: body.file.type,
      size: body.file.size,
    },
  }));
  api.takeBack.mockResolvedValue(null);
  api.putBack.mockResolvedValue(null);
  api.move.mockResolvedValue({
    moved: [{ message_id: "m1", folder_ids: ["f1"] }],
  });
  api.check.mockResolvedValue(checking());
  api.mark.mockResolvedValue(null);
  api.search.mockResolvedValue({ data: { threads: [], failed: [] } });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("the list", () => {
  it("opens on the inbox of every account", async () => {
    open();
    await row(trip.subject);
    expect(api.list).toHaveBeenCalledWith({
      role: "inbox",
      folder_id: null,
      account_id: null,
      unread: false,
      people: false,
      cursor: null,
    });
  });

  it("asks for new mail when opened and every ten seconds", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    open();
    await row(trip.subject);
    expect(api.check).toHaveBeenCalledTimes(1);
    await act(() => vi.advanceTimersByTimeAsync(11_000));
    expect(api.check).toHaveBeenCalledTimes(2);
  });

  it("reads the list again only when an account has changed", async () => {
    const queryClient = open();
    await row(trip.subject);
    const calls = api.list.mock.calls.length;

    await act(() => queryClient.invalidateQueries({ queryKey: ["accounts"] }));
    expect(api.list).toHaveBeenCalledTimes(calls);

    api.accounts = [{ ...gmail, changed_at: new Date() }, icloud];
    await act(() => queryClient.invalidateQueries({ queryKey: ["accounts"] }));
    await waitFor(() => expect(api.list).toHaveBeenCalledTimes(calls + 1));
  });

  it("shows what came as soon as the check is done", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    api.check.mockResolvedValue(checking(gmail.id));
    open();
    await row(trip.subject);
    const calls = api.list.mock.calls.length;

    const later = new Date(Date.now() + 1);
    api.accounts = [
      { ...gmail, last_synced_at: later, changed_at: later },
      icloud,
    ];
    await act(() => vi.advanceTimersByTimeAsync(1_500));

    expect(api.list).toHaveBeenCalledTimes(calls + 1);
  });

  it("checks when asked, and says so until every account is done", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    open();
    await row(trip.subject);
    const button = screen.getByRole("button", { name: "Check for new mail" });
    api.check.mockResolvedValue(checking(gmail.id, icloud.id));
    api.check.mockClear();

    fireEvent.click(button);
    expect(api.check).toHaveBeenCalledTimes(1);
    const later = new Date(Date.now() + 60_000);
    api.accounts = [{ ...gmail, last_synced_at: later }, icloud];
    // In steps, as what a step starts is only seen by the next.
    for (let step = 0; step < 4; step += 1)
      await act(() => vi.advanceTimersByTimeAsync(700));
    expect(button.getAttribute("aria-busy")).toBe("true");

    api.accounts = [
      { ...gmail, last_synced_at: later },
      { ...icloud, last_synced_at: later },
    ];
    await act(() => vi.advanceTimersByTimeAsync(1_500));
    expect(button.getAttribute("aria-busy")).toBe("false");
    expect(button.title).toBe("Check for new mail - checked just now");
    expect(api.toast.error).not.toHaveBeenCalled();
  });

  it("says when a check that was asked for gets no answer", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    api.accounts = [{ ...gmail, last_synced_at: new Date(0) }];
    api.check.mockImplementation(async () => checking(gmail.id));
    open();
    await row(trip.subject);
    await act(() => vi.advanceTimersByTimeAsync(21_000));
    expect(api.toast.error).not.toHaveBeenCalled();

    const button = screen.getByRole("button", { name: "Check for new mail" });
    fireEvent.click(button);
    await act(() => vi.advanceTimersByTimeAsync(21_000));
    expect(api.toast.error).toHaveBeenCalledWith(
      "Couldn't check for new mail. Bessel keeps trying.",
    );
    expect(button.getAttribute("aria-busy")).toBe("false");
  });

  it("stops at once when it was checked a moment ago", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    open();
    await row(trip.subject);
    const button = screen.getByRole("button", { name: "Check for new mail" });
    fireEvent.click(button);
    expect(button.getAttribute("aria-busy")).toBe("true");
    await act(() => vi.advanceTimersByTimeAsync(700));
    expect(button.getAttribute("aria-busy")).toBe("false");
  });

  it("moves between the mails with the arrows", async () => {
    open();
    const first = await row(trip.subject);
    first.focus();
    fireEvent.keyDown(first, { key: "ArrowDown" });
    expect(document.activeElement).toBe(await row(newsletter.subject));
    fireEvent.keyDown(document.activeElement as Element, { key: "ArrowUp" });
    expect(document.activeElement).toBe(first);
  });

  it.each([
    ["Unread", { unread: true, people: false }],
    ["People", { unread: false, people: true }],
  ])("shows only %s when asked", async (name, asked) => {
    open();
    fireEvent.click(await screen.findByRole("button", { name }));
    await waitFor(() =>
      expect(api.list.mock.lastCall?.[0]).toMatchObject(asked),
    );
  });

  it("fetches older mail until there is none", async () => {
    api.older.mockResolvedValueOnce({ added: 3, more: true, failed: [] });
    api.older.mockResolvedValueOnce({ added: 0, more: false, failed: [] });
    open();
    fireEvent.click(await screen.findByText("Fetch older mail"));
    await waitFor(() => expect(api.older).toHaveBeenCalledTimes(1));
    expect(api.older.mock.calls[0][0].body.role).toBe("inbox");
    fireEvent.click(await screen.findByText("Fetch older mail"));
    await screen.findByText(/everything/);
  });
});

describe("beside the list", () => {
  const wide = (px: number) =>
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(px);
  afterEach(() => vi.restoreAllMocks());
  const reading = () => screen.queryByRole("region", { name: "Reading" });

  it("goes on to the next mail when the open one is moved", async () => {
    wide(1000);
    await readTrip();
    expect((await row(trip.subject)).getAttribute("aria-current")).toBe("true");
    fireEvent.click(await button("Archive"));
    await waitFor(() =>
      expect(api.opened.mock.lastCall?.[0]).toBe(newsletter.id),
    );
    expect(reading()).not.toBeNull();
  });

  it("leaves the open mail when another is moved", async () => {
    wide(1000);
    api.threads = [
      trip,
      newsletter,
      { ...newsletter, id: "t9", subject: "Another" },
    ];
    await readTrip();
    const other = (await row(newsletter.subject)).closest("li") as HTMLElement;
    fireEvent.click(within(other).getByTitle("Delete"));
    await waitFor(() =>
      expect(api.move.mock.lastCall?.[0].path.thread_id).toBe(newsletter.id),
    );
    expect((await row(trip.subject)).getAttribute("aria-current")).toBe("true");
  });

  it("walks with the arrows, except from within the mail", async () => {
    wide(1000);
    await readTrip();
    press("ArrowDown", reading() as Element);
    await settled();
    expect(api.opened).toHaveBeenCalledTimes(1);
    press("ArrowDown", document.activeElement as Element);
    await waitFor(() =>
      expect(api.opened.mock.lastCall?.[0]).toBe(newsletter.id),
    );
  });

  it("closes instead when there is no room, or it isn't wanted", async () => {
    wide(700);
    await readTrip();
    fireEvent.click(await button("Archive"));
    expect(reading()).toBeNull();
    cleanup();

    wide(1000);
    open();
    fireEvent.click(await screen.findByLabelText("Read beside the list"));
    cleanup();
    await readTrip();
    expect(
      screen
        .getByLabelText("Read beside the list")
        .getAttribute("aria-pressed"),
    ).toBe("false");
    fireEvent.click(await button("Archive"));
    expect(reading()).toBeNull();
  });
});

describe("the folders", () => {
  const folders = async () =>
    within(await screen.findByRole("complementary", { name: "Mail folders" }));
  const place = async (name: RegExp) =>
    (await folders()).getByRole("button", { name });

  it("say where the mail lies and what waits, but not how much spam there is", async () => {
    open();
    expect((await place(/^Inbox/)).textContent).toBe("Inbox3 unread");
    expect((await place(/^Inbox/)).getAttribute("aria-current")).toBe("page");
    expect((await place(/^Spam/)).textContent).toBe("Spam");
    expect((await place(/^Mountains/)).title).toBe("Travel/Mountains");
  });

  it("open one, and leave the mail that was read and what was searched for", async () => {
    open();
    fireEvent.change(await screen.findByLabelText("Search all mail"), {
      target: { value: "cabin" },
    });
    expect((await place(/^Inbox/)).getAttribute("aria-current")).toBeNull();
    fireEvent.click(await row(trip.subject));
    await screen.findByRole("region", { name: "Reading" });

    fireEvent.click(await place(/^Bin/));
    expect(screen.queryByRole("region", { name: "Reading" })).toBeNull();
    await waitFor(() =>
      expect(api.list.mock.lastCall?.[0]).toMatchObject({ role: "trash" }),
    );
    expect((await place(/^Bin/)).getAttribute("aria-current")).toBe("page");

    fireEvent.click(await place(/^Mountains/));
    await waitFor(() =>
      expect(api.list.mock.lastCall?.[0]).toMatchObject({
        role: null,
        folder_id: "f11",
      }),
    );
  });

  it("count what was begun here among the drafts, and show it there and in the inbox", async () => {
    open();
    fireEvent.click(await button("New mail"));
    fireEvent.change(await screen.findByLabelText("Subject"), {
      target: { value: "Firewood" },
    });
    fireEvent.click(await place(/^Drafts/));
    expect((await place(/^Drafts/)).textContent).toBe("Drafts1 not sent");
    await button(/^Draft.*Firewood/);
    fireEvent.click(await place(/^Sent/));
    expect(page().queryByRole("button", { name: /^Draft/ })).toBeNull();
    fireEvent.click(await place(/^Inbox/));
    await button(/^Draft.*Firewood/);
  });
});

describe("search", () => {
  it("shows what is here at once, then what the providers find, each mail once", async () => {
    api.search.mockResolvedValue({
      data: {
        threads: [{ ...trip, id: "old", subject: "From long ago" }, trip],
        failed: ["sam@icloud.com"],
      },
    });
    open();
    await row(trip.subject);
    fireEvent.click(screen.getByLabelText("Search all mail"));
    fireEvent.change(screen.getByRole("searchbox"), {
      target: { value: "cabin" },
    });
    await screen.findByText(/Looking through the texts/);
    expect(api.search).not.toHaveBeenCalled();

    await row("From long ago");
    expect(api.search).toHaveBeenCalledTimes(1);
    expect(
      screen.getAllByRole("button", { name: new RegExp(trip.subject) }),
    ).toHaveLength(1);
    expect(
      screen.getByText(/Couldn.t look through sam@icloud.com/),
    ).toBeTruthy();
  });

  it("keeps the newest first when the two lists are joined", () => {
    expect(mergeThreads([newsletter], [trip]).map((t) => t.id)).toEqual([
      trip.id,
      newsletter.id,
    ]);
  });
});

describe("reading", () => {
  it("marks an unread conversation as read, once", async () => {
    open();
    fireEvent.click(await row(trip.subject));
    await screen.findByRole("heading", { name: trip.subject });
    await waitFor(() => expect(api.mark).toHaveBeenCalledTimes(1));
    expect(api.mark.mock.calls[0][0]).toMatchObject({
      path: { thread_id: trip.id },
      body: { unread: false },
    });
    expect((await row(trip.subject)).textContent).not.toContain("Unread");
  });

  it("doesn't mark what was only passed on the way", async () => {
    open();
    const first = await row(trip.subject);
    fireEvent.click(first);
    await screen.findByRole("heading", { name: trip.subject });
    fireEvent.keyDown(first, { key: "Escape" });
    await act(() => new Promise((done) => setTimeout(done, 900)));
    expect(api.mark).not.toHaveBeenCalled();
  });

  it("leaves out the quoted mail until asked for it", async () => {
    api.thread = {
      ...conversation,
      messages: [
        letter,
        {
          ...letter,
          id: "m9",
          text: "Yes!\n\nOn Monday, Robin wrote:\n> Shall we go?",
        },
      ],
    };
    open();
    fireEvent.click(await row(trip.subject));
    await screen.findByText("Yes!");
    fireEvent.click(await screen.findByLabelText("Show the quoted mail"));
    await screen.findByText(/> Shall we go/);
  });

  it("folds what lies between the first mail and the latest", async () => {
    api.thread = {
      ...conversation,
      messages: Array.from({ length: 7 }, (_, i) => ({
        ...letter,
        id: `n${i}`,
        text: `Letter ${i}.`,
      })),
    };
    open();
    fireEvent.click(await row(trip.subject));
    await screen.findByText("Letter 6.");
    screen.getByText("Letter 0.");
    screen.getByText("Letter 5.");
    expect(screen.queryByText("Letter 1.")).toBeNull();
    expect(screen.queryByText("Letter 4.")).toBeNull();
    fireEvent.click(screen.getByText("Show 4 earlier mails"));
    screen.getByText("Letter 1.");
    screen.getByText("Letter 4.");
  });

  it("goes to the mails around it, as far as there are any", async () => {
    open();
    fireEvent.click(await row(trip.subject));
    const newer = await screen.findByLabelText<HTMLButtonElement>("Newer mail");
    expect(newer.disabled).toBe(true);
    fireEvent.click(screen.getByLabelText("Older mail"));
    await waitFor(() =>
      expect(api.opened.mock.lastCall?.[0]).toBe(newsletter.id),
    );
    await waitFor(() =>
      expect(
        screen.getByLabelText<HTMLButtonElement>("Older mail").disabled,
      ).toBe(true),
    );
    expect(
      screen.getByLabelText<HTMLButtonElement>("Newer mail").disabled,
    ).toBe(false);
  });

  it("leaves one that is read alone", async () => {
    api.thread = { ...conversation, messages: [letter] };
    open();
    fireEvent.click(await row(newsletter.subject));
    await screen.findByText(/Shall we go in March/);
    expect(api.mark).not.toHaveBeenCalled();
  });

  it("puts it back, and says why, when the provider refuses", async () => {
    api.mark.mockRejectedValue({
      detail: "iCloud Mail didn't answer. The mail is as it was.",
    });
    open();
    fireEvent.click(await row(trip.subject));
    await waitFor(() =>
      expect(api.toast.error).toHaveBeenCalledWith(
        "iCloud Mail didn't answer. The mail is as it was.",
      ),
    );
    expect((await row(trip.subject)).textContent).toContain("Unread");
  });

  it("shows pictures from the web only when asked", async () => {
    open();
    fireEvent.click(await row(trip.subject));
    const page = async () =>
      (
        await screen.findByTitle<HTMLIFrameElement>("The mail's text")
      ).getAttribute("srcdoc");
    expect(await page()).toContain("img-src data:;");
    expect(await page()).toContain("default-src 'none'");

    fireEvent.click(screen.getByText("Show pictures"));

    expect(await page()).toContain("img-src data: https: http:;");
  });

  const picturesAllowed = async () =>
    (await screen.findByTitle<HTMLIFrameElement>("The mail's text"))
      .getAttribute("srcdoc")
      ?.includes("https: http:;");

  it("can always show pictures, once told to", async () => {
    open();
    fireEvent.click(await row(trip.subject));
    expect(await picturesAllowed()).toBe(false);

    fireEvent.click(screen.getByText("Always show"));

    await waitFor(async () => expect(await picturesAllowed()).toBe(true));
    expect(api.settings.mock.calls[0][0].body).toEqual({ show_pictures: true });
    expect(screen.queryByText("Show pictures")).toBeNull();
  });

  it("still asks before showing pictures in junk", async () => {
    api.pictures = true;
    api.thread = {
      ...conversation,
      messages: [{ ...designed, junk: true }],
    };
    open();
    fireEvent.click(await row(trip.subject));
    expect(await picturesAllowed()).toBe(false);
    expect(screen.queryByText("Always show")).toBeNull();
    fireEvent.click(screen.getByText("Show pictures"));
    expect(await picturesAllowed()).toBe(true);
  });

  it("never lets the mail run anything", async () => {
    open();
    fireEvent.click(await row(trip.subject));
    const frame = await screen.findByTitle("The mail's text");
    const allowed = frame.getAttribute("sandbox")?.split(" ") ?? [];
    expect(allowed).not.toContain("allow-scripts");
    expect(allowed).not.toContain("allow-forms");
    expect(allowed).not.toContain("allow-top-navigation");
  });
});

describe("connecting", () => {
  const connect = async (address: string, already: unknown[] = []) => {
    api.accounts = already;
    open();
    if (already.length > 0)
      fireEvent.pointerDown(await screen.findByLabelText(/change view/), {
        button: 0,
      });
    fireEvent.click(
      await screen.findByText(
        already.length > 0 ? "Connect another account" : "Connect your mail",
      ),
    );
    const dialog = within(await screen.findByRole("dialog"));
    fireEvent.change(dialog.getByRole("textbox"), {
      target: { value: address },
    });
    fireEvent.click(dialog.getByText("Continue"));
    return dialog;
  };
  const detected = (answer: object) =>
    api.detect.mockResolvedValue({
      data: {
        provider: "icloud",
        name: "iCloud",
        connected: false,
        reuses_calendar: false,
        needs_apple_address: false,
        ...answer,
      },
    });

  it("needs only the address when the calendar's password works", async () => {
    detected({ reuses_calendar: true });
    api.icloud.mockResolvedValue({ data: icloud });
    await connect("sam@icloud.com");
    await waitFor(() =>
      expect(api.toast.success).toHaveBeenCalledWith(
        "sam@icloud.com is connected",
      ),
    );
    expect(api.icloud.mock.calls[0][0].body).toEqual({
      email: "sam@icloud.com",
    });
  });

  it("asks for a password when the calendar's is refused", async () => {
    detected({ reuses_calendar: true });
    api.icloud.mockRejectedValue({ detail: "It doesn't open the mail." });
    const dialog = await connect("sam@icloud.com");
    await dialog.findByText("It doesn't open the mail.");
    fireEvent.change(dialog.getByLabelText("App-specific password"), {
      target: { value: "abcd-efgh-ijkl-mnop" },
    });
    api.icloud.mockResolvedValue({ data: icloud });
    fireEvent.click(dialog.getByText("Connect"));
    await waitFor(() => expect(api.icloud).toHaveBeenCalledTimes(2));
    expect(api.icloud.mock.calls[1][0].body).toEqual({
      email: "sam@icloud.com",
      app_password: "abcd-efgh-ijkl-mnop",
    });
  });

  it("opens Google and closes by itself once the account is there", async () => {
    detected({ provider: "google", name: "Google" });
    const popup = { location: { href: "" }, close: vi.fn() };
    vi.stubGlobal("open", () => popup);
    api.google.mockResolvedValue({
      data: { url: "https://accounts.google.com/x" },
    });
    const other = { ...gmail, id: "a9", email: "other@gmail.com" };
    api.known = [];
    const dialog = await connect("sam@gmail.com", [other]);
    fireEvent.click(await dialog.findByText("Continue to Google"));
    await dialog.findByText("Waiting for Google");
    await waitFor(() =>
      expect(popup.location.href).toBe("https://accounts.google.com/x"),
    );
    expect(api.google.mock.calls[0][0].query).toEqual({
      email: "sam@gmail.com",
    });

    expect(api.toast.success).not.toHaveBeenCalled();

    api.accounts = [other, gmail];
    await waitFor(
      () =>
        expect(api.toast.success).toHaveBeenCalledWith(
          "sam@gmail.com is connected",
        ),
      { timeout: 4000 },
    );
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("says so once, though a hidden tab keeps the closed dialog", async () => {
    detected({ provider: "google", name: "Google" });
    vi.stubGlobal("open", () => ({ location: { href: "" }, close: vi.fn() }));
    api.google.mockResolvedValue({ data: { url: "https://example.com" } });
    api.accounts = [];
    api.detect.mockResolvedValue({
      data: { provider: "google", name: "Google", connected: false },
    });
    const queryClient = new QueryClient();
    // Never closes: as when the closing animation waits for the tab to be seen.
    render(
      <QueryClientProvider client={queryClient}>
        <MailConnectDialog open onOpenChange={() => {}} />
      </QueryClientProvider>,
    );
    fireEvent.change(await screen.findByRole("textbox"), {
      target: { value: "sam@gmail.com" },
    });
    fireEvent.click(screen.getByText("Continue"));
    fireEvent.click(await screen.findByText("Continue to Google"));
    await screen.findByText("Waiting for Google");
    api.accounts = [gmail];
    for (let i = 1; i < 5; i++) {
      api.accounts = [{ ...gmail, changed_at: new Date(i) }];
      await act(() =>
        queryClient.invalidateQueries({ queryKey: ["accounts"] }),
      );
      await settled();
    }
    expect(api.toast.success).toHaveBeenCalledTimes(1);
  });

  it("says at once what isn't supported", async () => {
    detected({ provider: null, name: "Outlook" });
    const dialog = await connect("sam@office.example.com");
    await dialog.findByText(/is with Outlook, which Bessel can.t read yet/);
    expect(dialog.queryByText("Connect")).toBeNull();
  });

  it("offers the addresses the calendar already has", async () => {
    detected({ reuses_calendar: true });
    api.icloud.mockResolvedValue({ data: icloud });
    api.known = [{ id: "c1", provider: "icloud", email: "sam@icloud.com" }];
    api.accounts = [];
    open();
    fireEvent.click(await screen.findByText("Connect your mail"));
    fireEvent.click(await screen.findByText("sam@icloud.com"));
    await waitFor(() => expect(api.icloud).toHaveBeenCalledTimes(1));
  });
});

const press = (
  key: string,
  target: Element = document.activeElement ?? document.body,
) => fireEvent.keyDown(target, { key });
/** Beside the folders, which share names with what can be done with a mail. */
const page = () => {
  const list = screen.getByRole("region", { name: "List", hidden: true });
  return within(list.parentElement as HTMLElement);
};
const button = async (name: string | RegExp) => {
  await screen.findByRole("region", { name: "List" });
  return page().findByRole("button", { name });
};
const readTrip = async () => {
  open();
  fireEvent.click(await row(trip.subject));
  await button("Reply");
};
const lastToast = () => api.toast.mock.lastCall;

describe("moving", () => {
  it("hides the mail at once and puts it back on undo", async () => {
    let done = (_: unknown) => {};
    api.move.mockReturnValue(new Promise((resolve) => (done = resolve)));
    await readTrip();
    fireEvent.click(await button("Archive"));
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: /cabin/ })).toBeNull(),
    );
    expect(api.move.mock.lastCall?.[0]).toEqual({
      path: { thread_id: "t1" },
      body: { to: "archive" },
    });
    expect(screen.queryByRole("region", { name: "Reading" })).toBeNull();
    const moved = [{ message_id: "m1", folder_ids: ["f1"] }];
    api.threads = [newsletter];
    await act(async () => done({ moved }));
    expect(screen.queryByRole("button", { name: /cabin/ })).toBeNull();
    expect(lastToast()?.[0]).toBe("Archived");
    api.threads = [trip, newsletter];
    act(() => lastToast()?.[1].action.onClick());
    await row(trip.subject);
    expect(api.putBack.mock.lastCall?.[0]).toEqual({ body: { moved } });
  });

  it("shows it again, and says so, when it didn't go through", async () => {
    api.move.mockRejectedValue({ detail: "Gmail didn't answer" });
    await readTrip();
    fireEvent.click(await button("Delete"));
    await waitFor(() =>
      expect(api.toast.error).toHaveBeenCalledWith("Gmail didn't answer"),
    );
    await row(trip.subject);
  });

  it("only offers what can be done from where it is", async () => {
    api.thread = { ...conversation, roles: ["trash"] };
    await readTrip();
    expect(page().queryByRole("button", { name: "Archive" })).toBeNull();
    expect(page().queryByRole("button", { name: "Delete" })).toBeNull();
    fireEvent.pointerDown(await button("More"), { button: 0 });
    fireEvent.click(await screen.findByText("Move to inbox"));
    await waitFor(() =>
      expect(api.move.mock.lastCall?.[0].body).toEqual({ to: "inbox" }),
    );
  });
});

describe("shortcuts", () => {
  it("archives and deletes the open mail, but never from a text", async () => {
    await readTrip();
    fireEvent.click(screen.getByLabelText("Search all mail"));
    press("e", screen.getByRole("searchbox"));
    press("#", document.body);
    fireEvent.keyDown(await row(trip.subject), { key: "e", ctrlKey: true });
    await settled();
    expect(api.move).not.toHaveBeenCalled();
    press("#", await row(trip.subject));
    await waitFor(() =>
      expect(api.move.mock.lastCall?.[0].body).toEqual({ to: "trash" }),
    );
  });

  it("leaves the letters alone in a menu, which finds its lines by them", async () => {
    await readTrip();
    fireEvent.pointerDown(await button("More"), { button: 0 });
    press("e", await screen.findByText("Mark as spam"));
    await settled();
    expect(api.move).not.toHaveBeenCalled();
  });

  it("moves the row it stands on, and goes on to the next without opening it", async () => {
    open();
    const first = await row(trip.subject);
    press("e", document.body);
    press("e", first);
    await waitFor(() => expect(api.move).toHaveBeenCalledTimes(1));
    expect(api.move.mock.lastCall?.[0]).toEqual({
      path: { thread_id: trip.id },
      body: { to: "archive" },
    });
    await waitFor(async () =>
      expect(document.activeElement).toBe(await row(newsletter.subject)),
    );
    expect(screen.queryByRole("region", { name: "Reading" })).toBeNull();
  });

  it("walks through the list with J and K, and through the mails once one is open", async () => {
    open();
    const first = await row(trip.subject);
    const second = await row(newsletter.subject);
    press("j", first);
    expect(document.activeElement).toBe(second);
    press("k", second);
    expect(document.activeElement).toBe(first);
    expect(api.opened).not.toHaveBeenCalled();

    fireEvent.click(first);
    const reading = await screen.findByRole("region", { name: "Reading" });
    // The shortcuts work from there, though the row that was clicked is hidden.
    expect(document.activeElement?.contains(reading)).toBe(true);
    press("j", document.activeElement as Element);
    await waitFor(() =>
      expect(api.opened.mock.lastCall?.[0]).toBe(newsletter.id),
    );
    press("Escape", document.activeElement as Element);
    expect(screen.queryByRole("region", { name: "Reading" })).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(second));
  });

  it("opens the search with a slash", async () => {
    open();
    press("/", await row(trip.subject));
    expect(document.activeElement).toBe(screen.getByRole("searchbox"));
  });
});

describe("writing", () => {
  const text = () => screen.findByLabelText<HTMLTextAreaElement>("Text");
  const type = (field: Element, value: string) =>
    fireEvent.change(field, { target: { value } });

  it("answers everyone with the conversation's subject", async () => {
    await readTrip();
    fireEvent.click(await button("Reply all"));
    type(await text(), "Yes!");
    fireEvent.click(await button("Send"));
    await waitFor(() => expect(api.send).toHaveBeenCalledOnce());
    const { body, headers } = api.send.mock.calls[0][0];
    expect(body).toEqual({
      account_id: "a1",
      to: designed.reply_to,
      cc: designed.reply_all_cc,
      bcc: [],
      subject: null,
      text: "Yes!",
      answers: "m2",
      forwards: null,
      forwarded_files: [],
      file_ids: [],
    });
    expect(headers["Idempotency-Key"]).toBeTruthy();
    await waitFor(() => expect(screen.queryByLabelText("Text")).toBeNull());
    expect(page().queryByRole("button", { name: /^Draft/ })).toBeNull();
  });

  it("keeps the text when it couldn't be sent, and tries as the same mail", async () => {
    api.send.mockRejectedValueOnce({ detail: "Say it again" });
    await readTrip();
    press("r", await row(trip.subject));
    type(await text(), "Yes!");
    fireEvent.keyDown(await text(), { key: "Enter", ctrlKey: true });
    expect((await screen.findByRole("alert")).textContent).toBe("Say it again");
    expect((await text()).value).toBe("Yes!");
    fireEvent.click(await button("Send"));
    await waitFor(() => expect(api.send).toHaveBeenCalledTimes(2));
    const [first, second] = api.send.mock.calls.map(([call]) => call.headers);
    expect(second).toEqual(first);
  });

  it("keeps what is written when the page is left, and nothing when it is empty", async () => {
    await readTrip();
    fireEvent.click(await button("Reply"));
    fireEvent.click(await row(newsletter.subject));
    expect(page().queryByRole("button", { name: /^Draft/ })).toBeNull();
    fireEvent.click(await row(trip.subject));
    fireEvent.click(await button("Reply"));
    type(await text(), "Half a thou");
    cleanup();
    open();
    fireEvent.click(await button(/^Draft/));
    expect((await text()).value).toBe("Half a thou");
  });

  it("takes several addresses, and stops at one that isn't", async () => {
    open();
    fireEvent.click(await button("New mail"));
    const to = await screen.findByRole("combobox", { name: "To" });
    fireEvent.click(await button("Send without a subject"));
    expect(screen.getByRole("alert").textContent).toBe("Say who it is for.");
    type(to, "robin@example.com, nobody");
    fireEvent.click(await button("Send without a subject"));
    expect(screen.getByRole("alert").textContent).toBe(
      '"nobody" isn\'t an email address.',
    );
    await settled();
    expect(api.send).not.toHaveBeenCalled();
    type(to, "Kim Lind <kim@example.com>");
    type(screen.getByLabelText("Subject"), "Hi");
    fireEvent.click(await button("Send"));
    await waitFor(() => expect(api.send).toHaveBeenCalledOnce());
    expect(api.send.mock.lastCall?.[0].body).toMatchObject({
      to: [{ name: "Kim Lind", address: "kim@example.com" }],
      subject: "Hi",
      answers: null,
    });
  });

  it("suggests people the user has written with", async () => {
    api.found = [
      { name: "Robin Ek", address: "robin@example.com" },
      { name: null, address: "robert@example.com" },
    ];
    open();
    fireEvent.click(await button("New mail"));
    const to = await screen.findByRole("combobox", { name: "To" });
    type(to, "rob");
    await screen.findByRole("option", { name: "robert@example.com" });
    press("ArrowDown", to);
    press("Enter", to);
    await button("Remove robert@example.com");
  });
});

describe("files", () => {
  const file = (name: string, size = 3) => {
    const made = new File(["abc"], name, { type: "application/pdf" });
    Object.defineProperty(made, "size", { value: size });
    return made;
  };
  const choose = (...files: File[]) =>
    fireEvent.change(screen.getByLabelText("Files to attach"), {
      target: { files },
    });
  const text = () => screen.findByLabelText<HTMLTextAreaElement>("Text");
  const answer = async () => {
    await readTrip();
    fireEvent.click(await button("Reply"));
    fireEvent.change(await text(), { target: { value: "Here" } });
  };
  const sent = async () => {
    await waitFor(() => expect(api.send).toHaveBeenCalled());
    return api.send.mock.lastCall?.[0].body;
  };

  it("waits for the upload, and keeps what is typed meanwhile", async () => {
    let done = () => {};
    const uploaded = new Promise<void>((resolve) => {
      done = resolve;
    });
    const upload = api.upload.getMockImplementation();
    api.upload.mockImplementation(async (call) => {
      await uploaded;
      return upload?.(call);
    });
    await answer();
    choose(file("a.pdf"), file("b.pdf"));
    await screen.findByText("Attaching a.pdf");
    fireEvent.change(await text(), { target: { value: "Here they are" } });
    fireEvent.keyDown(await text(), { key: "Enter", ctrlKey: true });
    await settled();
    expect(api.send).not.toHaveBeenCalled();
    done();
    await button("Remove b.pdf");
    expect((await text()).value).toBe("Here they are");
    fireEvent.click(await button("Remove a.pdf"));
    await waitFor(() =>
      expect(api.forget.mock.lastCall?.[0]).toEqual({
        path: { file_id: "id of a.pdf" },
      }),
    );
    fireEvent.click(await button("Send"));
    expect((await sent()).file_ids).toEqual(["id of b.pdf"]);
  });

  it("takes files dropped and pasted, but not the picture of copied words", async () => {
    await answer();
    const data = (files: File[], words = "") => ({
      files,
      types: ["Files"],
      getData: () => words,
    });
    fireEvent.drop(await text(), { dataTransfer: data([file("a.pdf")]) });
    await button("Remove a.pdf");
    fireEvent.paste(await text(), { clipboardData: data([file("b.png")]) });
    await button("Remove b.png");
    fireEvent.paste(await text(), {
      clipboardData: data([file("c.png")], "words"),
    });
    await settled();
    expect(api.upload).toHaveBeenCalledTimes(2);
  });

  it("says which file didn't come along, and what is too large", async () => {
    await answer();
    choose(file("film.mov", 18_000_001));
    expect(screen.getByRole("alert").textContent).toBe(
      "film.mov doesn't fit: a mail can hold 18.0 MB of files.",
    );
    expect(api.upload).not.toHaveBeenCalled();
    api.upload.mockRejectedValueOnce({});
    choose(file("a.pdf"), file("b.pdf"));
    await button("Remove b.pdf");
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toBe(
        "Couldn't attach a.pdf",
      ),
    );
  });

  it("comes back with its files when it is called back", async () => {
    const kept = {
      id: "x",
      name: "plan.pdf",
      content_type: "application/pdf",
      size: 5,
    };
    api.outgoing = [{ ...outgoing, files: [kept], file_ids: ["x"] }];
    open();
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
    await button("Remove plan.pdf");
  });
});

describe("forwarding", () => {
  it("passes on the last mail with the files that are left", async () => {
    const logo = { ...designed.attachments[0], number: 2, content_id: "logo" };
    api.thread = {
      ...conversation,
      messages: [
        letter,
        { ...designed, attachments: [...designed.attachments, logo] },
      ],
    };
    await readTrip();
    press("f", await row(trip.subject));
    expect(
      (await screen.findByLabelText<HTMLInputElement>("Subject")).value,
    ).toBe("Fwd: The cabin in March");
    fireEvent.click(await button(`Remove ${designed.attachments[1].name}`));
    fireEvent.change(screen.getByRole("combobox", { name: "To" }), {
      target: { value: "bo@example.com" },
    });
    fireEvent.click(await button("Send"));
    await waitFor(() => expect(api.send).toHaveBeenCalledOnce());
    expect(api.send.mock.lastCall?.[0].body).toMatchObject({
      to: [{ name: null, address: "bo@example.com" }],
      subject: "Fwd: The cabin in March",
      answers: null,
      forwards: "m2",
      forwarded_files: [0],
    });
  });

  it("can pass on an earlier mail, and leaves no trace when nothing is written", async () => {
    await readTrip();
    const [first] = screen.getAllByRole("article");
    fireEvent.click(within(first).getByRole("button", { expanded: false }));
    fireEvent.click(within(first).getByRole("button", { name: "Forward" }));
    await screen.findByLabelText("Subject");
    expect(localStorage.getItem("bessel:mail-drafts")).toContain(
      '"forwards":"m1"',
    );
    fireEvent.click(await row(newsletter.subject));
    await settled();
    expect(page().queryByRole("button", { name: /^Draft/ })).toBeNull();
    expect(localStorage.getItem("bessel:mail-drafts")).toBe("[]");
  });

  it("goes on with a mail begun before there were files", async () => {
    localStorage.setItem(
      "bessel:mail-drafts",
      JSON.stringify([
        {
          id: "old",
          accountId: "a1",
          threadId: null,
          answers: null,
          to: [],
          cc: [],
          bcc: [],
          subject: "Old",
          text: "Before",
        },
      ]),
    );
    open();
    fireEvent.click(await button(/^Draft/));
    expect(
      (await screen.findByLabelText<HTMLTextAreaElement>("Text")).value,
    ).toBe("Before");
  });
});

describe("on its way", () => {
  it("brings the whole text back when it is called back", async () => {
    api.outgoing = [outgoing];
    api.takeBack.mockImplementation(async () => {
      api.outgoing = [];
    });
    open();
    await screen.findByText(/Sending to Robin Ek in/);
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
    expect(
      (await screen.findByLabelText<HTMLTextAreaElement>("Text")).value,
    ).toBe(outgoing.text);
    expect(screen.getByLabelText<HTMLInputElement>("Subject").value).toBe(
      "Skis",
    );
  });

  it("can be called back while another mail is read, also on a phone", async () => {
    api.outgoing = [outgoing];
    await readTrip();
    expect(
      (await screen.findByRole("button", { name: "Undo" })).closest(
        "aside, section[aria-label=Reading]",
      ),
    ).toBeNull();
  });

  it("says when it was too late", async () => {
    api.outgoing = [outgoing];
    api.takeBack.mockRejectedValue({ detail: "Too late: it has been sent." });
    open();
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
    await waitFor(() =>
      expect(api.toast.error).toHaveBeenCalledWith(
        "Too late: it has been sent.",
      ),
    );
    expect(screen.queryByLabelText("Text")).toBeNull();
  });

  it("says once when it has been sent", async () => {
    api.outgoing = [outgoing];
    const queryClient = open();
    await screen.findByText(/Sending to Robin Ek in/);
    api.outgoing = [{ ...outgoing, status: "sent" }];
    const again = () =>
      act(() => queryClient.invalidateQueries({ queryKey: ["outgoing"] }));
    await again();
    await waitFor(() => expect(screen.queryByText(/Sending to/)).toBeNull());
    await again();
    expect(api.toast.success.mock.calls).toEqual([["Sent to Robin Ek"]]);
  });

  it("asks to look before a mail that may have gone is sent again", async () => {
    api.outgoing = [
      { ...outgoing, status: "unsure", error: "The connection broke" },
    ];
    open();
    await screen.findByText(/may have been sent: The connection broke/);
    fireEvent.click(await screen.findByRole("button", { name: "It was sent" }));
    await waitFor(() => expect(api.takeBack).toHaveBeenCalledOnce());
    expect(screen.queryByLabelText("Text")).toBeNull();
  });
});
