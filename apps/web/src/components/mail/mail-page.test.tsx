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
  check: vi.fn(),
  search: vi.fn(),
  mark: vi.fn(),
  older: vi.fn(),
  detect: vi.fn(),
  icloud: vi.fn(),
  google: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("sonner", () => ({ toast: api.toast }));
vi.mock("@/lib/client", () => ({ client: {} }));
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
  getMailThreadQueryKey: () => ["thread"],
  getMailThreadOptions: ({ path }: { path: { thread_id: string } }) => ({
    queryKey: ["thread", path.thread_id],
    queryFn: async () => api.thread,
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
  api.check.mockResolvedValue({});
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
      cursor: null,
    });
  });

  it("asks for new mail when opened and every half minute", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    open();
    await row(trip.subject);
    expect(api.check).toHaveBeenCalledTimes(1);
    await act(() => vi.advanceTimersByTimeAsync(31_000));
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

  it("moves between the mails with the arrows", async () => {
    open();
    const first = await row(trip.subject);
    first.focus();
    fireEvent.keyDown(first, { key: "ArrowDown" });
    expect(document.activeElement).toBe(await row(newsletter.subject));
    fireEvent.keyDown(document.activeElement as Element, { key: "ArrowUp" });
    expect(document.activeElement).toBe(first);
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
    fireEvent.change(screen.getByLabelText("Search all mail"), {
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
    fireEvent.click(
      already.length > 0
        ? await screen.findByLabelText("Connect another account")
        : await screen.findByText("Connect your mail"),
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
