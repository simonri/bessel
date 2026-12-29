// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  ready: [] as { id: string }[],
  redone: 0,
  returned: [] as unknown[],
  waiting: 0,
  approved: [] as string[],
  done: [] as unknown[],
  decided: [] as unknown[],
  fails: false,
  showSensitive: false,
  refreshTasks: vi.fn(),
  openPage: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
}));

vi.mock("@/hooks/use-settings", () => ({
  useSettings: () => ({ settings: { showSensitive: api.showSensitive } }),
}));
vi.mock("@/components/open-page-context", () => ({
  useOpenPage: () => api.openPage,
}));
vi.mock("@/components/task-detail-dialog", () => ({
  TaskDetailDialogController: ({ taskId }: { taskId: string | null }) =>
    taskId && <p>Task {taskId}</p>,
}));
vi.mock("@/hooks/use-task-cache", () => ({
  useTaskCacheHelpers: () => ({ invalidateAll: api.refreshTasks }),
}));
vi.mock("sonner", () => ({
  toast: { success: api.success, error: api.error },
}));
vi.mock("@bessel/client", async (importOriginal) => {
  const drop = (id: string) => {
    if (api.fails) throw new Error("no");
    api.ready = api.ready.filter((work) => work.id !== id);
  };
  type Call = { path: { work_id: string }; body?: unknown };
  return {
    ...(await importOriginal<typeof import("@bessel/client")>()),
    listPreparedWorkQueryKey: () => ["prepared"],
    listPreparedWorkOptions: () => ({
      queryKey: ["prepared"],
      queryFn: async () => ({
        ready: api.ready,
        being_redone: api.redone,
        returned: api.returned,
        waiting_for_claude: api.waiting,
      }),
    }),
    approvePreparedWorkMutation: () => ({
      mutationFn: async ({ path, body }: Call) => {
        drop(path.work_id);
        api.done.push(body);
        api.approved.push(path.work_id);
        return { task_id: "t", task_title: "Switch plan", created: true };
      },
    }),
    decideOnPreparedWorkMutation: () => ({
      mutationFn: async ({ path, body }: Call) => {
        drop(path.work_id);
        api.decided.push([path.work_id, body]);
      },
    }),
  };
});

const { PreparedBlock } = await import("./prepared-block");

const work = (id: string, extra = {}) => ({
  id,
  title: `Plan ${id}`,
  why: `Because ${id}`,
  next_step: "Switch plan",
  result: "Take the **small** one ![x](https://example.com/x.png)",
  unsure: null,
  private: false,
  task_id: null,
  created_at: new Date(),
  ...extra,
});
const click = (name: string | RegExp) =>
  fireEvent.click(screen.getByRole("button", { name }));

let on: "today" | "life" = "today";
function mount(...ready: { id: string }[]) {
  api.ready = ready;
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <PreparedBlock on={on} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  on = "today";
  Object.assign(api, {
    redone: 0,
    returned: [],
    waiting: 0,
    approved: [],
    done: [],
    decided: [],
    fails: false,
    showSensitive: false,
  });
  vi.clearAllMocks();
});
afterEach(cleanup);

describe("PreparedBlock", () => {
  it("shows the whole result and moves it to the tasks", async () => {
    mount(work("a", { unsure: "The price" }), work("b"));
    await screen.findByText("Because a");
    click(/Plan a/);
    expect(screen.getByText("small").tagName).toBe("STRONG");
    expect(screen.getByText("The price")).toBeTruthy();
    expect(screen.getByText(/Becomes the task "Switch plan"/)).toBeTruthy();
    expect(document.querySelector("img")).toBeNull();

    click("Add to tasks");

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(screen.queryByText("Plan a")).toBeNull());
    expect(screen.getByText("Plan b")).toBeTruthy();
    expect(api.approved).toEqual(["a"]);
    expect(api.refreshTasks).toHaveBeenCalled();
    expect(api.success).toHaveBeenCalledWith('"Switch plan" is in your tasks');
  });

  it("says when it goes into a task that is there already", async () => {
    mount(work("a", { task_id: "t" }));
    await screen.findByText("Plan a");
    click(/Plan a/);
    expect(
      screen.getByRole("button", { name: "Add to the task" }),
    ).toBeTruthy();
    expect(screen.queryByText(/Becomes the task/)).toBeNull();
  });

  it("sends it back only with what should be different", async () => {
    mount(work("a"));
    await screen.findByText("Plan a");
    click(/Plan a/);
    click("Ask for changes…");
    const send = screen.getByRole("button", { name: "Ask for changes" });
    expect(send).toHaveProperty("disabled", true);
    fireEvent.change(screen.getByLabelText("What should be different"), {
      target: { value: " Cheaper " },
    });
    click("Ask for changes");
    await waitFor(() =>
      expect(api.decided).toEqual([
        ["a", { status: "changes", note: "Cheaper" }],
      ]),
    );
  });

  it("drops it, and takes that back", async () => {
    mount(work("a"));
    await screen.findByText("Plan a");
    click(/Plan a/);
    click("Discard this");
    await waitFor(() => expect(screen.queryByRole("region")).toBeNull());
    expect(api.decided).toEqual([["a", { status: "discarded", note: null }]]);

    api.success.mock.calls[0]?.[1].action.onClick();

    await waitFor(() =>
      expect(api.decided[1]).toEqual(["a", { status: "ready", note: null }]),
    );
  });

  it("stays open and says so when it couldn't be saved", async () => {
    mount(work("a"));
    await screen.findByText("Plan a");
    click(/Plan a/);
    api.fails = true;
    click("Add to tasks");
    await waitFor(() => expect(api.error).toHaveBeenCalled());
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("keeps what's private in Life, and only counts it on Today", async () => {
    const both = [work("a", { private: true }), work("b")];
    const today = mount(...both);
    await screen.findByText("Plan b");
    expect(screen.queryByText("Plan a")).toBeNull();
    expect(screen.queryByText("Because a")).toBeNull();
    click("1 more in Life");
    expect(api.openPage).toHaveBeenCalledWith("life");
    today.unmount();

    on = "life";
    api.redone = 1;
    const life = mount(...both);
    expect(await screen.findByText("Plan a")).toBeTruthy();
    expect(screen.queryByText("Plan b")).toBeNull();
    expect(screen.queryByText(/waiting for a new version/)).toBeNull();
    life.unmount();

    on = "today";
    api.showSensitive = true;
    mount(...both);
    expect(await screen.findByText("Plan a")).toBeTruthy();
    expect(screen.queryByText(/in Life/)).toBeNull();
  });

  it("says where it is when all of it is private", async () => {
    mount(work("a", { private: true }));
    expect(await screen.findByText("1 in Life")).toBeTruthy();
  });

  it("says what is being redone, and is gone when nothing is", async () => {
    api.redone = 1;
    const block = mount();
    expect(await screen.findByText("1 waiting for a new version")).toBeTruthy();
    block.unmount();
    api.redone = 0;
    mount();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByRole("region")).toBeNull();
  });

  it("ticks off a task Claude was given, or lets the user take it", async () => {
    const given = { task_id: "t", task_title: "Compare", assigned: true };
    mount(work("a", given), work("b", given));
    fireEvent.click(await screen.findByText("Plan a"));
    expect(screen.queryByRole("button", { name: "Discard this" })).toBeNull();
    click("Done");
    await waitFor(() =>
      expect(api.success).toHaveBeenCalledWith('"Switch plan" is done'),
    );

    fireEvent.click(await screen.findByText("Plan b"));
    click("I'll take it");
    await waitFor(() => expect(api.approved).toEqual(["a", "b"]));
    expect(api.done).toEqual([{ done: true }, { done: false }]);
  });

  it("opens a task Claude gave back, and says how many it has", async () => {
    api.returned = [{ task_id: "t9", title: "Table", reason: "How many?" }];
    api.waiting = 2;
    mount();
    fireEvent.click(await screen.findByText("Claude gave it back: How many?"));
    expect(screen.getByText("Task t9")).toBeTruthy();
    click(/Claude starts on 2 tasks/);
    expect(api.openPage).toHaveBeenCalledWith("tasks");
  });
});
