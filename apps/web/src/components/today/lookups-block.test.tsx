// @vitest-environment jsdom
import type { LookupSchema } from "@bessel/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Call = { path: { lookup_id: string }; body?: Record<string, unknown> };
const api = vi.hoisted(() => ({
  open: [] as LookupSchema[],
  closed: [] as LookupSchema[],
  earlier: null as LookupSchema | null,
  asked: vi.fn(),
  followed: vi.fn(),
  updated: vi.fn(),
  tasked: vi.fn(),
  searches: [] as unknown[],
  toast: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
}));

vi.mock("@/hooks/use-task-cache", () => ({
  useTaskCacheHelpers: () => ({ invalidateAll: vi.fn() }),
}));
vi.mock("sonner", () => ({
  toast: Object.assign(api.toast, { success: api.success, error: api.error }),
}));
vi.mock("@bessel/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@bessel/client")>()),
  listLookupsQueryKey: () => ["lookups"],
  listLookupsOptions: () => ({
    queryKey: ["lookups"],
    queryFn: async () => ({ open: api.open, closed: api.closed.length }),
  }),
  listClosedLookupsQueryKey: () => ["closed"],
  listClosedLookupsOptions: ({ query }: { query?: unknown }) => ({
    queryKey: ["closed", query],
    queryFn: async () => {
      api.searches.push(query);
      return { items: api.closed, total_count: api.closed.length };
    },
  }),
  askLookupMutation: () => ({
    mutationFn: async ({ body }: { body: { text: string } }) => {
      await api.asked(body);
      return { lookup: lookup("new"), earlier: api.earlier };
    },
  }),
  followUpLookupMutation: () => ({
    mutationFn: async (call: Call) => api.followed(call.path, call.body),
  }),
  updateLookupMutation: () => ({
    mutationFn: async ({ path, body }: Call) => {
      api.updated(path.lookup_id, body);
      if (body?.closed)
        api.open = api.open.filter((item) => item.id !== path.lookup_id);
    },
  }),
  makeLookupATaskMutation: () => ({
    mutationFn: async ({ path }: Call) => {
      api.tasked(path.lookup_id);
      return { task_id: "t", task_title: "Switch plan" };
    },
  }),
}));

const { LookupsBlock } = await import("./lookups-block");

const at = new Date(2026, 9, 5, 5, 30);
const blank = {
  details: null,
  sources: [],
  unsure: null,
  next_step: null,
  reminder: null,
  done: false,
  tasks: [],
};
const lookup = (id: string, extra: Partial<LookupSchema> = {}) =>
  ({
    id,
    question: `Question ${id}`,
    state: "waiting",
    new: false,
    turn: 1,
    tries: 0,
    entries: [{ ...blank, kind: "asked", text: `Question ${id}`, at }],
    created_at: at,
    closed_at: null,
    ...extra,
  }) as LookupSchema;
const answered = (id: string, extra: Partial<LookupSchema> = {}) =>
  lookup(id, {
    state: "answered",
    entries: [
      { ...blank, kind: "asked", text: `Question ${id}`, at },
      {
        ...blank,
        kind: "found",
        text: `Answer ${id}`,
        sources: [{ label: "A mail", url: null }],
        unsure: "The fee",
        at,
      },
    ],
    ...extra,
  });

const click = (name: string | RegExp) =>
  fireEvent.click(screen.getByRole("button", { name }));
const write = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label, { selector: "input" }), {
    target: { value },
  });
const dialog = () => screen.findByRole("dialog");

async function mount(...open: LookupSchema[]) {
  api.open = open;
  render(
    <QueryClientProvider client={new QueryClient()}>
      <LookupsBlock />
    </QueryClientProvider>,
  );
  if (open[0]) await screen.findByText(open[0].question);
}

beforeEach(() => {
  for (const value of Object.values(api))
    if (vi.isMockFunction(value)) value.mockReset();
  Object.assign(api, { open: [], closed: [], earlier: null, searches: [] });
});
afterEach(cleanup);

describe("LookupsBlock", () => {
  it("leaves a question with Enter, and shows that it waits", async () => {
    await mount();
    api.asked.mockImplementation(() => {
      api.open = [lookup("a")];
    });
    write("Leave something for Claude", "  When does it end? ");
    fireEvent.submit(
      screen.getByLabelText("Leave something for Claude", {
        selector: "input",
      }),
    );

    await screen.findByText("Claude takes it tonight");
    expect(api.asked).toHaveBeenCalledWith({ text: "When does it end?" });
    const input = screen.getByLabelText("Leave something for Claude", {
      selector: "input",
    });
    expect((input as HTMLInputElement).value).toBe("");
  });

  it("keeps what was written when it couldn't be saved", async () => {
    await mount();
    api.asked.mockRejectedValue(new Error("offline"));
    write("Leave something for Claude", "When?");
    click("Hand over");

    await waitFor(() => expect(api.error).toHaveBeenCalled());
    const input = screen.getByLabelText("Leave something for Claude", {
      selector: "input",
    });
    expect((input as HTMLInputElement).value).toBe("When?");
  });

  it("offers the old answer when something alike was asked before", async () => {
    api.earlier = answered("old", { state: "closed" });
    await mount();
    write("Leave something for Claude", "Again?");
    click("Hand over");

    await screen.findByText(/left something like this before: Question old/);
    click("Show the answer");

    expect(await screen.findByText("Answer old")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Put back on Today" }),
    ).toBeTruthy();
  });

  it("shows every new answer, and the rest on request", async () => {
    const fresh = ["a", "b", "c", "d"].map((id) => answered(id, { new: true }));
    await mount(...fresh, lookup("e", { tries: 1 }), lookup("f"));
    expect(screen.getAllByText("New answer")).toHaveLength(4);
    expect(screen.queryByText("Question e")).toBeNull();

    click("Show all 6");

    expect(screen.getByText(/tries again tonight/)).toBeTruthy();
    expect(screen.getByText("Question f")).toBeTruthy();
  });

  it("marks an answer as seen when it's opened, and leaves it on Today", async () => {
    await mount(answered("a", { new: true }));
    click(/^Question a/);

    const shown = within(await dialog());
    expect(shown.getByText("The fee")).toBeTruthy();
    expect(shown.getByText("A mail")).toBeTruthy();
    await waitFor(() =>
      expect(api.updated.mock.calls).toEqual([["a", { seen: true }]]),
    );
    fireEvent.keyDown(await dialog(), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByText("Question a")).toBeTruthy();
  });

  it("closes a question only on request, and takes it back", async () => {
    await mount(answered("a"));
    click(/^Question a/);
    await dialog();
    expect(api.updated).not.toHaveBeenCalled();
    click("Done with this");

    await waitFor(() => expect(screen.queryByText("Question a")).toBeNull());
    expect(api.updated).toHaveBeenLastCalledWith("a", { closed: true });
    api.success.mock.calls[0][1].action.onClick();
    await waitFor(() =>
      expect(api.updated).toHaveBeenLastCalledWith("a", { closed: false }),
    );
  });

  it("ticks off what has an answer straight from the list, but not what still waits", async () => {
    await mount(answered("a"), lookup("b"));
    expect(
      screen.queryByRole("button", { name: 'Done with "Question b"' }),
    ).toBeNull();

    click('Done with "Question a"');

    await waitFor(() => expect(screen.queryByText("Question a")).toBeNull());
    expect(api.updated.mock.calls).toEqual([["a", { closed: true }]]);
    expect(screen.queryByRole("dialog")).toBeNull();
    api.success.mock.calls[0][1].action.onClick();
    await waitFor(() =>
      expect(api.updated).toHaveBeenLastCalledWith("a", { closed: false }),
    );
  });

  it("says what was done about a complaint, and which tasks it became", async () => {
    const complaint = answered("a", { new: true });
    Object.assign(complaint.entries[1], {
      done: true,
      text: "At most 80 words from tomorrow",
      sources: [],
      tasks: [{ task_id: "t", title: "Shorten the report" }],
    });
    await mount(complaint);
    expect(screen.getByText("Dealt with")).toBeTruthy();
    expect(screen.queryByText("New answer")).toBeNull();

    click(/^Question a/);

    const shown = within(await dialog());
    expect(shown.getByText(/^Dealt with/)).toBeTruthy();
    expect(shown.getByText("In your tasks: Shorten the report")).toBeTruthy();
  });

  it("explains itself only while there's nothing in it", async () => {
    await mount();
    expect(
      await screen.findByText(/^Claude takes it tonight and/),
    ).toBeTruthy();
    cleanup();
    await mount(lookup("a"));
    expect(screen.queryByText(/^Claude takes it tonight and/)).toBeNull();
  });

  it("asks more in the same conversation", async () => {
    await mount(answered("a"));
    click(/^Question a/);
    await dialog();
    write("Say more", " What does it cost? ");
    fireEvent.submit(screen.getByLabelText("Say more"));

    await waitFor(() =>
      expect(api.followed).toHaveBeenCalledWith(
        { lookup_id: "a" },
        { text: "What does it cost?" },
      ),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("makes the answer a task", async () => {
    await mount(answered("a"));
    click(/^Question a/);
    await dialog();
    click("Make it a task");
    await waitFor(() =>
      expect(api.success).toHaveBeenCalledWith(
        '"Switch plan" is in your tasks',
      ),
    );
    expect(api.tasked).toHaveBeenCalledWith("a");
  });

  it("lets you keep looking only for what wasn't found", async () => {
    await mount(lookup("a", { state: "stuck", tries: 3 }), answered("b"));
    click(/^Question b/);
    await dialog();
    expect(screen.queryByRole("button", { name: "Keep looking" })).toBeNull();
    fireEvent.keyDown(await dialog(), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    click(/^Question a/);
    await dialog();
    click("Keep looking");
    await waitFor(() =>
      expect(api.updated).toHaveBeenLastCalledWith("a", { again: true }),
    );
  });

  it("finds earlier questions and puts one back", async () => {
    api.closed = [answered("old", { state: "closed" })];
    await mount(lookup("a"));
    click("Earlier");
    await screen.findByText("Answer old");
    write("Search earlier", "plan");
    await waitFor(() =>
      expect(api.searches).toContainEqual({ search: "plan" }),
    );

    click(/^Question old/);
    await screen.findByText("The fee");
    click("Put back on Today");
    await waitFor(() =>
      expect(api.updated).toHaveBeenLastCalledWith("old", { closed: false }),
    );
  });
});
