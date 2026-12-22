// @vitest-environment jsdom
import type { TaskSchema } from "@bessel/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetUserStorageForTests } from "@/lib/user-storage";

const actions = vi.hoisted(() => ({ start: vi.fn(), complete: vi.fn() }));
const saved = vi.hoisted(() => vi.fn());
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
  saveMemoryEventMutation: () => ({ mutationFn: saved }),
}));

const { TasksPart } = await import("./today-page");
const { CaptureBlock } = await import("./capture-block");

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
    <QueryClientProvider client={new QueryClient()}>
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
  saved.mockReset().mockResolvedValue({});
});
afterEach(cleanup);

describe("the task to start with", () => {
  const tasks = [task("First", { priority: 4 }), task("Second")];

  it("starts it", () => {
    mount(<TasksPart now={NOW} tasks={tasks} />);
    expect(focus().textContent).toContain("First");
    fireEvent.click(screen.getByRole("button", { name: "Start" }));
    expect(actions.start).toHaveBeenCalledWith(tasks[0]);
  });

  it("offers something else, remembered for the day and forgotten the next", () => {
    const first = mount(<TasksPart now={NOW} tasks={tasks} />);
    fireEvent.click(screen.getByRole("button", { name: "Something else" }));
    expect(focus().textContent).toContain("Second");
    first.unmount();

    const again = mount(<TasksPart now={NOW} tasks={tasks} />);
    expect(focus().textContent).toContain("Second");
    again.unmount();

    mount(<TasksPart now={new Date(2026, 9, 9, 9)} tasks={tasks} />);
    expect(focus().textContent).toContain("First");
  });

  it("comes back round after the last one", () => {
    mount(<TasksPart now={NOW} tasks={tasks} />);
    const other = () =>
      fireEvent.click(screen.getByRole("button", { name: "Something else" }));
    other();
    other();
    expect(focus().textContent).toContain("First");
    other();
    expect(focus().textContent).toContain("Second");
  });

  it("only asks to finish what's started", () => {
    const started = task("Started", { status: "in_progress" });
    mount(<TasksPart now={NOW} tasks={[started]} />);
    expect(screen.queryByRole("button", { name: "Start" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(actions.complete).toHaveBeenCalledWith(started);
  });
});

describe("CaptureBlock", () => {
  it("saves a line about today as private", async () => {
    mount(<CaptureBlock />);
    fireEvent.change(screen.getByLabelText("What happened today"), {
      target: { value: " Met an old friend " },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(saved).toHaveBeenCalledTimes(1));
    expect(saved.mock.calls[0][0].body).toMatchObject({
      title: "Met an old friend",
      sensitivity: "private",
    });
  });
});
