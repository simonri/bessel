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
  create: vi.fn(),
  update: vi.fn(),
  upload: vi.fn(),
}));

vi.mock("@bessel/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@bessel/client")>();
  return {
    ...actual,
    listProjectsOptions: () => ({
      queryKey: ["projects"],
      queryFn: async () => [
        { id: "p1", name: "Website redesign" },
        { id: "p2", name: "Uni" },
      ],
    }),
    createTaskMutation: () => ({ mutationFn: api.create }),
    updateTaskMutation: () => ({ mutationFn: api.update }),
    uploadTaskAttachmentMutation: () => ({ mutationFn: api.upload }),
  };
});

const { TaskFormDialog, dueDateQuickPicks, firstOccurrence } = await import(
  "./create-task-dialog"
);

/** A Tuesday. */
const NOW = new Date(2026, 9, 27, 12, 0);

function mount() {
  const onOpenChange = vi.fn();
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <TaskFormDialog open onOpenChange={onOpenChange} />
    </QueryClientProvider>,
  );
  return { onOpenChange };
}

// jsdom has no layout, which the editor asks for when it scrolls to the cursor.
Range.prototype.getClientRects = () => [] as unknown as DOMRectList;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  Element.prototype.scrollIntoView ??= () => {};
  Element.prototype.hasPointerCapture ??= () => false;
  api.create.mockReset();
  api.create.mockImplementation(async (vars) => ({
    id: "t1",
    ...vars.body,
  }));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const dueInput = () => screen.getByLabelText("Due date") as HTMLInputElement;

const pressedPicks = () =>
  screen
    .getAllByRole("button", { pressed: true })
    .map((button) => button.textContent);

const RECURRENCES = ["No recurrence", "Daily", "Weekly", "Monthly", "Yearly"];

async function chooseRecurrence(label: string) {
  const trigger = screen
    .getAllByRole("combobox")
    .find((el) => RECURRENCES.includes(el.textContent ?? "")) as HTMLElement;
  fireEvent.keyDown(trigger, { key: "Enter" });
  fireEvent.click(await screen.findByRole("option", { name: label }));
  await waitFor(() => expect(trigger.textContent).toBe(label));
}

async function submit(title = "Water the plants") {
  fireEvent.change(screen.getByLabelText(/Title/), {
    target: { value: title },
  });
  fireEvent.click(screen.getByRole("button", { name: "Create task" }));
  await waitFor(() => expect(api.create).toHaveBeenCalledTimes(1));
  return api.create.mock.calls[0][0].body;
}

describe("TaskFormDialog", () => {
  it("closes the project suggestions on the first Escape and the dialog on the second", async () => {
    const { onOpenChange } = mount();
    const project = screen.getByPlaceholderText("e.g. Website redesign");

    fireEvent.focus(project);
    fireEvent.change(project, { target: { value: "web" } });
    await screen.findByRole("button", { name: "Website redesign" });

    fireEvent.keyDown(project, { key: "Escape" });
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Website redesign" }),
      ).toBeNull(),
    );
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeTruthy();

    fireEvent.keyDown(project, { key: "Escape" });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("closes an open select on the first Escape and the dialog on the second", async () => {
    const { onOpenChange } = mount();
    const recurrence = screen
      .getAllByRole("combobox")
      .find((el) => el.textContent === "No recurrence") as HTMLElement;

    fireEvent.keyDown(recurrence, { key: "Enter" });
    await screen.findByRole("listbox");

    fireEvent.keyDown(screen.getByRole("listbox"), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
    expect(onOpenChange).not.toHaveBeenCalled();

    fireEvent.keyDown(recurrence, { key: "Escape" });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("sets the due date from the quick picks and marks the one in use", async () => {
    mount();
    expect(dueInput().value).toBe("");
    expect(screen.queryAllByRole("button", { pressed: true })).toEqual([]);

    fireEvent.click(screen.getByRole("button", { name: "Tomorrow" }));
    expect(dueInput().value).toBe("2026-10-28");
    expect(pressedPicks()).toEqual(["Tomorrow"]);

    fireEvent.click(screen.getByRole("button", { name: "Next week" }));
    expect(dueInput().value).toBe("2026-11-02");
    expect(pressedPicks()).toEqual(["Next week"]);

    fireEvent.change(dueInput(), { target: { value: "2026-10-27" } });
    expect(pressedPicks()).toEqual(["Today"]);

    fireEvent.change(dueInput(), { target: { value: "2026-10-30" } });
    expect(screen.queryAllByRole("button", { pressed: true })).toEqual([]);

    fireEvent.click(screen.getByRole("button", { name: "Today" }));
    const body = await submit();
    expect(body.due_date).toEqual(new Date("2026-10-27T00:00:00Z"));
  });
});

describe("TaskFormDialog routines", () => {
  it("starts a routine today when no due date is set", async () => {
    mount();

    await chooseRecurrence("Weekly");
    expect(dueInput().value).toBe("2026-10-27");

    const body = await submit();
    expect(body).toMatchObject({
      is_recurring: true,
      rrule_frequency: "weekly",
      due_date: new Date("2026-10-27T00:00:00Z"),
    });
  });

  it("keeps a due date the user already set", async () => {
    mount();
    fireEvent.click(screen.getByRole("button", { name: "Next week" }));

    await chooseRecurrence("Daily");
    expect(dueInput().value).toBe("2026-11-02");

    await chooseRecurrence("No recurrence");
    expect(dueInput().value).toBe("2026-11-02");
  });

  it("takes the filled-in date out again when the recurrence goes back to none, unless the user changed it", async () => {
    mount();

    await chooseRecurrence("Monthly");
    await chooseRecurrence("No recurrence");
    expect(dueInput().value).toBe("");

    await chooseRecurrence("Monthly");
    fireEvent.click(screen.getByRole("button", { name: "Today" }));
    await chooseRecurrence("No recurrence");
    expect(dueInput().value).toBe("2026-10-27");

    fireEvent.change(dueInput(), { target: { value: "" } });
    await chooseRecurrence("Monthly");
    fireEvent.change(dueInput(), { target: { value: "2026-10-28" } });
    fireEvent.change(dueInput(), { target: { value: "2026-10-27" } });
    await chooseRecurrence("No recurrence");
    expect(dueInput().value).toBe("2026-10-27");
  });

  it("still starts a routine today when its due date was cleared", async () => {
    mount();

    await chooseRecurrence("Yearly");
    fireEvent.change(dueInput(), { target: { value: "" } });

    const body = await submit();
    expect(body.due_date).toEqual(new Date("2026-10-27T00:00:00Z"));
  });

  it("starts a weekly routine on its weekday, and back on today without one", async () => {
    mount();

    await chooseRecurrence("Weekly");
    const weekday = screen
      .getAllByRole("combobox")
      .find((el) => el.textContent === "Same as due date") as HTMLElement;
    fireEvent.keyDown(weekday, { key: "Enter" });
    fireEvent.click(await screen.findByRole("option", { name: "Friday" }));
    await waitFor(() => expect(dueInput().value).toBe("2026-10-30"));

    await chooseRecurrence("Daily");
    expect(dueInput().value).toBe("2026-10-27");
  });

  it("starts a monthly routine on its day of the month", async () => {
    mount();

    await chooseRecurrence("Monthly");
    fireEvent.change(screen.getByLabelText("Day of month"), {
      target: { value: "3" },
    });
    expect(dueInput().value).toBe("2026-11-03");

    const body = await submit();
    expect(body).toMatchObject({
      rrule_day_of_month: 3,
      due_date: new Date("2026-11-03T00:00:00Z"),
    });
  });

  it("doesn't move a date the user picked when the routine's day changes", async () => {
    mount();
    fireEvent.click(screen.getByRole("button", { name: "Tomorrow" }));

    await chooseRecurrence("Monthly");
    fireEvent.change(screen.getByLabelText("Day of month"), {
      target: { value: "3" },
    });
    expect(dueInput().value).toBe("2026-10-28");
  });

  it("uploads the images still in the text once the task exists, and points the text at them", async () => {
    api.update.mockReset().mockResolvedValue({});
    api.upload
      .mockReset()
      .mockResolvedValueOnce({ id: "a1" })
      .mockRejectedValueOnce(new Error("too large"));
    mount();
    await screen.findByLabelText("Description");
    const files = ["one.png", "gone.png", "large.png"].map(
      (name) => new File(["x"], name, { type: "image/png" }),
    );
    fireEvent.drop(screen.getByRole("heading", { name: "New task" }), {
      dataTransfer: { files, types: ["Files"] },
    });
    await screen.findByAltText("large.png");
    fireEvent.click(screen.getAllByRole("button", { name: "Remove image" })[1]);
    expect(api.upload).not.toHaveBeenCalled();

    await submit();

    await waitFor(() => expect(api.update).toHaveBeenCalledTimes(1));
    expect(
      api.upload.mock.calls.map(([vars]) => [
        vars.path.task_id,
        vars.body.file.name,
      ]),
    ).toEqual([
      ["t1", "one.png"],
      ["t1", "large.png"],
    ]);
    const { description } = api.update.mock.calls[0][0].body;
    expect(description.trim()).toBe("![one.png](attachment:a1)");
  });

  it("leaves a one-off task without a due date", async () => {
    mount();

    const body = await submit();
    expect(body.is_recurring).toBe(false);
    expect(body.due_date).toBeUndefined();
  });
});

describe("firstOccurrence", () => {
  it("finds the weekday on or after today, Monday being 0", () => {
    expect(firstOccurrence("2026-10-27", { dayOfWeek: 1 })).toBe("2026-10-27");
    expect(firstOccurrence("2026-10-27", { dayOfWeek: 0 })).toBe("2026-11-02");
    expect(firstOccurrence("2026-11-01", { dayOfWeek: 6 })).toBe("2026-11-01");
  });

  it("finds the day of the month, clamped to short months", () => {
    expect(firstOccurrence("2026-10-27", { dayOfMonth: 27 })).toBe(
      "2026-10-27",
    );
    expect(firstOccurrence("2026-10-27", { dayOfMonth: 3 })).toBe("2026-11-03");
    expect(firstOccurrence("2026-11-05", { dayOfMonth: 31 })).toBe(
      "2026-11-30",
    );
    expect(firstOccurrence("2027-01-31", { dayOfMonth: 30 })).toBe(
      "2027-02-28",
    );
  });
});

describe("dueDateQuickPicks", () => {
  it("counts from the given day, with next week on the coming Monday", () => {
    expect(dueDateQuickPicks("2026-10-31")).toEqual([
      { label: "Today", value: "2026-10-31" },
      { label: "Tomorrow", value: "2026-11-01" },
      { label: "Next week", value: "2026-11-02" },
    ]);
  });

  it("puts next week a full week out when today is a Monday", () => {
    expect(dueDateQuickPicks("2026-11-02")[2]).toEqual({
      label: "Next week",
      value: "2026-11-09",
    });
  });

  it("hands the task to Claude", async () => {
    mount();
    fireEvent.keyDown(screen.getByRole("combobox", { name: "Who does it" }), {
      key: "Enter",
    });
    fireEvent.click(await screen.findByRole("option", { name: /^Claude/ }));
    expect((await submit()).assignee).toBe("claude");
  });
});
