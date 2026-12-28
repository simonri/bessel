// @vitest-environment jsdom
import type { TaskSchema } from "@bessel/client";
import {
  focusManager,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apiDate } from "@/lib/local-day";
import { resetUserStorageForTests } from "@/lib/user-storage";

const actions = vi.hoisted(() => ({
  start: vi.fn(),
  complete: vi.fn(),
  reschedule: vi.fn(),
}));
const moods = vi.hoisted(() => ({
  list: [] as { id: string; mood: string; why: string | null; at: Date }[],
  why: vi.fn(),
}));
const briefing = vi.hoisted(() => ({
  items: [] as Record<string, unknown>[],
  settle: vi.fn(),
  toast: vi.fn(),
}));
vi.mock("sonner", () => ({
  toast: Object.assign(briefing.toast, { error: vi.fn(), success: vi.fn() }),
}));
const daily = vi.hoisted(() => ({ focus: null as unknown, update: vi.fn() }));
vi.mock("@/hooks/use-task-status-actions", () => ({
  useTaskStatusActions: () => actions,
}));
vi.mock("./get-started", () => ({
  useGetStarted: () => ({ shown: false }),
  GetStartedCard: () => null,
  AddTaskButton: () => null,
}));
vi.mock("@bessel/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@bessel/client")>()),
  listMoodsQueryKey: () => ["moods"],
  listMoodsOptions: () => ({
    queryKey: ["moods"],
    queryFn: async () => ({ moods: moods.list }),
  }),
  markMoodMutation: () => ({
    mutationFn: async ({ body }: { body: { mood: string } }) => {
      moods.list = [{ id: "m1", mood: body.mood, why: null, at: NOW }];
    },
  }),
  sayWhyMutation: () => ({ mutationFn: moods.why }),
  takeBackMoodMutation: () => ({
    mutationFn: async () => {
      moods.list = [];
    },
  }),
  getBriefingQueryKey: () => ["briefing"],
  getBriefingOptions: () => ({
    queryKey: ["briefing"],
    queryFn: async () => ({
      briefing: {
        id: "b1",
        items: briefing.items,
        closing: "The rest can wait",
      },
    }),
  }),
  settleBriefingItemMutation: () => ({
    mutationFn: (sent: unknown) => briefing.settle(sent),
  }),
  getDailyFocusQueryKey: () => ["focus"],
  getDailyFocusOptions: () => ({
    queryKey: ["focus"],
    queryFn: async () => ({ focus: daily.focus }),
  }),
  updateDailyFocusMutation: () => ({ mutationFn: daily.update }),
}));

const { TasksPart } = await import("./today-page");
const { MoodBlock } = await import("./mood-block");

const NOW = new Date(2026, 9, 8, 14);
const task = (id: string, extra: Partial<TaskSchema> = {}) =>
  ({
    id,
    title: id,
    status: "todo",
    due_date: new Date(2026, 9, 7),
    ...extra,
  }) as TaskSchema;

function mount(node: React.ReactNode) {
  return render(
    <QueryClientProvider
      client={
        new QueryClient({
          // As the app has it.
          defaultOptions: { queries: { refetchOnWindowFocus: false } },
        })
      }
    >
      {node}
    </QueryClientProvider>,
  );
}
const focus = () => screen.getByRole("region", { name: "Start here" });

beforeEach(() => {
  localStorage.clear();
  resetUserStorageForTests();
  actions.start.mockReset();
  actions.complete.mockReset();
  actions.reschedule.mockReset().mockResolvedValue({});
  daily.focus = null;
  briefing.items = [];
  briefing.settle.mockReset().mockResolvedValue({});
  briefing.toast.mockReset();
  moods.list = [];
  moods.why.mockReset().mockResolvedValue({});
  daily.update.mockReset();
});
afterEach(cleanup);

describe("the task to start with", () => {
  const tasks = [task("First", { priority: 4 }), task("Second")];

  it("starts it", () => {
    mount(<TasksPart now={NOW} tasks={tasks} />);
    expect(focus().textContent).toContain("First");
    fireEvent.click(screen.getByRole("button", { name: "Start task" }));
    expect(actions.start).toHaveBeenCalledWith(tasks[0]);
  });

  const undo = () => briefing.toast.mock.calls[0][1].action.onClick();

  it("moves to tomorrow, and can be put back", async () => {
    mount(<TasksPart now={NOW} tasks={tasks} />);
    expect(screen.queryByRole("button", { name: "Let it go" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Move to tomorrow" }));
    await waitFor(() => expect(briefing.toast).toHaveBeenCalled());
    expect(briefing.toast.mock.calls[0][0]).toBe("“First” moved to tomorrow");
    expect(actions.reschedule.mock.calls).toEqual([
      [tasks[0], { status: "todo", due_date: apiDate("2026-10-09") }],
    ]);
    undo();
    await waitFor(() =>
      expect(actions.reschedule.mock.calls[1]).toEqual([tasks[0], tasks[0]]),
    );
  });

  it("counts from the day one is still in, and stops what was started", async () => {
    const started = task("Started", { status: "in_progress" });
    mount(<TasksPart now={new Date(2026, 9, 9, 2)} tasks={[started]} />);
    fireEvent.click(screen.getByRole("button", { name: "Move to tomorrow" }));
    await waitFor(() =>
      expect(actions.reschedule).toHaveBeenCalledWith(started, {
        status: "todo",
        due_date: apiDate("2026-10-09"),
      }),
    );
  });

  it("says nothing was moved when it wasn't", async () => {
    actions.reschedule.mockRejectedValue(new Error("offline"));
    mount(<TasksPart now={NOW} tasks={tasks} />);
    fireEvent.click(screen.getByRole("button", { name: "Move to tomorrow" }));
    await waitFor(() => expect(actions.reschedule).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(briefing.toast).not.toHaveBeenCalled();
  });

  it("only asks to finish what's started", () => {
    const started = task("Started", { status: "in_progress" });
    mount(<TasksPart now={NOW} tasks={[started]} />);
    expect(screen.queryByRole("button", { name: "Start task" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Mark as done" }));
    expect(actions.complete).toHaveBeenCalledWith(started);
  });
});

describe("what Claude chose for the day", () => {
  const tasks = [task("First", { priority: 4 }), task("Second")];
  const chosen = (extra = {}) => ({
    id: "f1",
    day: new Date(2026, 9, 8),
    title: "Pay the invoice",
    why: "It's due tomorrow",
    task_id: null,
    done: false,
    state: "open",
    url: null,
    asks: null,
    answer: null,
    ...extra,
  });

  it("comes first, with why, and the tasks wait below", async () => {
    daily.focus = chosen();
    mount(<TasksPart now={NOW} tasks={tasks} />);
    await screen.findByText("It's due tomorrow");
    expect(focus().textContent).toContain("Pay the invoice");
    const rest = screen.getByRole("region", { name: "Then" }).textContent;
    expect(rest).toMatch(/First.*Second/);
  });

  it("is ticked off here, and then the tasks take over", async () => {
    daily.focus = chosen();
    daily.update.mockResolvedValue(chosen({ done: true, state: "done" }));
    mount(<TasksPart now={NOW} tasks={tasks} />);
    await screen.findByText("It's due tomorrow");
    fireEvent.click(screen.getByRole("button", { name: "Mark as done" }));
    await waitFor(() => expect(focus().textContent).toContain("First"));
    expect(daily.update.mock.calls[0][0]).toMatchObject({
      path: { focus_id: "f1" },
      body: { state: "done" },
    });
    expect(actions.complete).not.toHaveBeenCalled();
    expect(screen.getByText(/^- done\./)).toBeTruthy();
  });

  it("finishes the task behind it too, which isn't listed again", async () => {
    daily.focus = chosen({ task_id: "Second" });
    daily.update.mockResolvedValue(chosen({ done: true, state: "done" }));
    mount(<TasksPart now={NOW} tasks={tasks} />);
    await screen.findByText("It's due tomorrow");
    expect(
      screen.getByRole("region", { name: "Then" }).textContent,
    ).not.toContain("Second");
    fireEvent.click(screen.getByRole("button", { name: "Mark as done" }));
    expect(actions.complete).toHaveBeenCalledWith(tasks[1]);
  });

  it.each(["moved", "dropped"])("is gone once it was %s", async (state) => {
    daily.focus = chosen({ state });
    mount(<TasksPart now={NOW} tasks={tasks} />);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(focus().textContent).toContain("First");
    expect(screen.queryByText("Pay the invoice")).toBeNull();
  });

  it.each([
    ["tel:+4621000000", "Call +4621000000"],
    ["https://www.example.com/pay", "Open example.com"],
  ])("opens where it's done", async (url, name) => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    daily.focus = chosen({ url });
    mount(<TasksPart now={NOW} tasks={tasks} />);
    fireEvent.click(await screen.findByRole("button", { name }));
    expect(open).toHaveBeenCalledWith(url, "_blank", "noopener");
  });

  it("is done by writing what it asks for", async () => {
    daily.focus = chosen({ asks: "What do you want from next year?" });
    daily.update.mockResolvedValue(chosen({ done: true, state: "done" }));
    mount(<TasksPart now={NOW} tasks={tasks} />);
    const field = await screen.findByRole("textbox", {
      name: "What do you want from next year?",
    });
    const save = screen.getByRole("button", { name: "Save" });
    expect((save as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(field, { target: { value: " More time outside " } });
    fireEvent.click(save);
    await waitFor(() =>
      expect(daily.update.mock.calls[0][0]).toMatchObject({
        path: { focus_id: "f1" },
        body: { state: "done", answer: "More time outside" },
      }),
    );
  });

  it.each([
    ["Move to tomorrow", "moved", "“Pay the invoice” moved to tomorrow"],
    ["Let it go", "dropped", "“Pay the invoice” let go"],
  ])(
    "steps aside for good with %s, until undone",
    async (name, state, said) => {
      daily.focus = chosen();
      daily.update.mockImplementation(async ({ body }) => {
        daily.focus = chosen({ state: body.state });
        return daily.focus;
      });
      const first = mount(<TasksPart now={NOW} tasks={tasks} />);
      await screen.findByText("It's due tomorrow");
      fireEvent.click(screen.getByRole("button", { name }));
      await waitFor(() => expect(focus().textContent).toContain("First"));
      expect(daily.update.mock.calls[0][0]).toMatchObject({
        path: { focus_id: "f1" },
        body: { state },
      });
      expect(actions.reschedule).not.toHaveBeenCalled();
      await waitFor(() => expect(briefing.toast.mock.calls[0][0]).toBe(said));
      first.unmount();

      mount(<TasksPart now={NOW} tasks={tasks} />);
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(focus().textContent).toContain("First");
      briefing.toast.mock.calls[0][1].action.onClick();
      await waitFor(() =>
        expect(daily.update.mock.calls[1][0]).toMatchObject({
          body: { state: "open" },
        }),
      );
    },
  );

  it("takes its task along, but leaves the day of one due later", async () => {
    const later = task("Later", { due_date: apiDate("2026-10-20") });
    daily.focus = chosen({ task_id: "Later" });
    daily.update.mockResolvedValue(chosen({ state: "moved" }));
    mount(<TasksPart now={NOW} tasks={[...tasks, later]} />);
    await screen.findByText("It's due tomorrow");
    expect(screen.queryByRole("button", { name: "Let it go" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Move to tomorrow" }));
    await waitFor(() =>
      expect(actions.reschedule).toHaveBeenCalledWith(later, {
        status: "todo",
        due_date: apiDate("2026-10-20"),
      }),
    );
  });
});

describe("Claude's choice while the page stays open", () => {
  const tasks = [task("First", { priority: 4 }), task("Second")];
  const pick = (extra = {}) => ({
    id: "f1",
    day: new Date(2026, 9, 8),
    title: "First",
    why: "It's due tomorrow",
    task_id: "First",
    done: false,
    state: "open",
    url: null,
    asks: null,
    answer: null,
    ...extra,
  });

  it("is looked up again when coming back to the window", async () => {
    mount(<TasksPart now={NOW} tasks={tasks} />);
    expect(focus().textContent).toContain("First");
    await waitFor(() => expect(focusManager.isFocused()).toBe(true));
    await new Promise((resolve) => setTimeout(resolve, 0));
    daily.focus = pick({ title: "Chosen in the morning", task_id: null });
    focusManager.setFocused(false);
    focusManager.setFocused(true);
    await waitFor(() =>
      expect(focus().textContent).toContain("Chosen in the morning"),
    );
    focusManager.setFocused(undefined);
  });
});

describe("a day that isn't as usual", () => {
  const tasks = [task("First", { priority: 4 }), task("Second")];
  const mountBoth = (now = NOW) =>
    mount(
      <>
        <TasksPart now={now} tasks={tasks} />
        <MoodBlock now={now} />
      </>,
    );
  const click = (name: string) =>
    fireEvent.click(screen.getByRole("button", { name }));

  it("leaves one thing when tired, and the rest on request", async () => {
    mountBoth();
    await screen.findByText("Not quite as usual?");
    expect(screen.getByText("Second")).toBeTruthy();
    click("Tired");
    await screen.findByText(/That one is enough today/);
    expect(focus().textContent).toContain("First");
    expect(screen.queryByText("Second")).toBeNull();
    click("Show the other 1");
    expect(screen.getByText("Second")).toBeTruthy();
  });

  it("takes why with a click, and can be taken back", async () => {
    mountBoth();
    await screen.findByText("Not quite as usual?");
    click("Tired");
    fireEvent.click(await screen.findByRole("button", { name: "Slept badly" }));
    await waitFor(() =>
      expect(moods.why.mock.calls[0][0]).toMatchObject({
        path: { mood_id: "m1" },
        body: { why: "Slept badly" },
      }),
    );
    click("Undo");
    await screen.findByText("Not quite as usual?");
    expect(screen.getByText("Second")).toBeTruthy();
  });

  it("is as usual again when energetic or hours later", async () => {
    moods.list = [{ id: "m1", mood: "energetic", why: null, at: NOW }];
    const first = mountBoth();
    await screen.findByText("Energetic");
    expect(screen.getByText("Second")).toBeTruthy();
    first.unmount();

    moods.list = [{ id: "m1", mood: "tired", why: null, at: NOW }];
    mountBoth(new Date(NOW.getTime() + 7 * 3600_000));
    await screen.findByText("Not quite as usual?");
    expect(screen.getByText("Second")).toBeTruthy();
  });
});

describe("what costs to miss", () => {
  const tasks = [task("First", { priority: 4 }), task("Bill"), task("Third")];
  const item = (title: string, extra: Record<string, unknown> = {}) => ({
    id: `item-${title}`,
    title,
    why: `Why ${title}`,
    task_id: null,
    url: null,
    moves_task: false,
    ...extra,
  });
  const card = () => screen.findByRole("region", { name: "Costs to miss" });

  it("has its tasks to itself, and leaves out the one to start with", async () => {
    briefing.items = [
      item("Pay the bill", { task_id: "Bill", moves_task: true }),
      item("Do the first", { task_id: "First" }),
    ];
    mount(<TasksPart now={NOW} tasks={tasks} />);
    const text = (await card()).textContent;
    expect(text).toContain("Pay the bill");
    expect(text).toContain("The rest can wait");
    expect(text).not.toContain("Do the first");
    const then = screen.getByRole("region", { name: "Then" }).textContent;
    expect(then).toContain("Third");
    expect(then).not.toContain("Bill");
  });

  it("isn't there when nothing is left", async () => {
    briefing.items = [item("Do the first", { task_id: "First" })];
    mount(<TasksPart now={NOW} tasks={tasks} />);
    await waitFor(() => expect(focus()).toBeTruthy());
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByText("The rest can wait")).toBeNull();
  });

  it.each([
    ["Done", "done", { task_id: "Bill" }, "“Pay” ticked off"],
    ["Done", "done", {}, "“Pay” done"],
    [
      "Move to tomorrow",
      "later",
      { task_id: "Bill", moves_task: true },
      "“Pay” moved to tomorrow",
    ],
    ["Hide for today", "later", {}, "“Pay” hidden for today"],
  ])(
    "%s says what it did and can be undone",
    async (name, state, extra, said) => {
      briefing.items = [item("Pay", extra)];
      mount(<TasksPart now={NOW} tasks={tasks} />);
      fireEvent.click(within(await card()).getByRole("button", { name }));
      await waitFor(() =>
        expect(briefing.toast).toHaveBeenCalledWith(said, expect.anything()),
      );
      const path = { briefing_id: "b1", item_id: "item-Pay" };
      expect(briefing.settle).toHaveBeenLastCalledWith({
        path,
        body: { state },
      });

      briefing.toast.mock.calls[0][1].action.onClick();
      await waitFor(() =>
        expect(briefing.settle).toHaveBeenLastCalledWith({
          path,
          body: { state: "open" },
        }),
      );
    },
  );

  it("says which site a link opens, without telling it where from", async () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    briefing.items = [item("Pay", { url: "https://www.example.com/pay?x=1" })];
    mount(<TasksPart now={NOW} tasks={tasks} />);
    await card();
    fireEvent.click(screen.getByRole("button", { name: "Open example.com" }));
    expect(open).toHaveBeenCalledWith(
      "https://www.example.com/pay?x=1",
      "_blank",
      "noopener",
    );
  });
});
