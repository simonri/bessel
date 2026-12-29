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
import type { Editor } from "@tiptap/core";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  task: null as unknown as TaskSchema,
  update: vi.fn(),
  complete: vi.fn(),
  reopen: vi.fn(),
  deleteAttachment: vi.fn(),
  upload: vi.fn(),
}));

vi.mock("@bessel/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@bessel/client")>();
  return {
    ...actual,
    getTaskOptions: (
      options: Parameters<typeof actual.getTaskQueryKey>[0],
    ) => ({
      queryKey: actual.getTaskQueryKey(options),
      queryFn: async () => api.task,
    }),
    listProjectsOptions: () => ({
      queryKey: ["projects"],
      queryFn: async () => [{ id: "p1", name: "Uni" }],
    }),
    updateTaskMutation: () => ({ mutationFn: api.update }),
    completeTaskMutation: () => ({
      mutationFn: api.complete,
    }),
    reopenTaskMutation: () => ({
      mutationFn: api.reopen,
    }),
    deleteTaskAttachmentMutation: () => ({ mutationFn: api.deleteAttachment }),
    uploadTaskAttachmentMutation: () => ({ mutationFn: api.upload }),
    getTaskAttachmentFile: async () => ({
      data: new Blob(["x"], { type: "image/png" }),
    }),
  };
});

const { writeMarkdown } = await import("./task-description/markdown");
const { TaskDetailDialogController } = await import("./task-detail-dialog");

const NOW = new Date(2026, 9, 21, 12, 0);

function makeTask(overrides: Partial<TaskSchema> = {}): TaskSchema {
  return {
    id: "t1",
    title: "Write report",
    description: null,
    status: "todo",
    priority: 0,
    due_date: null,
    project: null,
    attachments: [],
    is_recurring: false,
    created_at: new Date(2026, 9, 1),
    modified_at: new Date(2026, 9, 20),
    completed_at: null,
    ...overrides,
  } as TaskSchema;
}

function Host({
  taskId,
  onOpenChange,
}: {
  taskId: string;
  onOpenChange: (open: boolean) => void;
}) {
  const [open, setOpen] = useState(true);
  return (
    <TaskDetailDialogController
      taskId={open ? taskId : null}
      onOpenChange={(next) => {
        onOpenChange(next);
        setOpen(next);
      }}
    />
  );
}

async function mount(task: TaskSchema = makeTask()) {
  api.task = task;
  const onOpenChange = vi.fn();
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <Host taskId={task.id} onOpenChange={onOpenChange} />
    </QueryClientProvider>,
  );
  await screen.findByRole("dialog");
  return { onOpenChange };
}

/** Lets queued mutations run, so a save that shouldn't happen has had its chance to. */
const flush = () => new Promise((resolve) => setTimeout(resolve, 50));

/** The description's editor, once it has loaded. */
async function editor() {
  const dom = await screen.findByLabelText("Description");
  return (dom as HTMLElement & { editor: Editor }).editor;
}

const written = (editor: Editor) => writeMarkdown(editor.state.doc);

const image = (id: string) =>
  ({ id, filename: "shot.png", content_type: "image/png" }) as NonNullable<
    TaskSchema["attachments"]
  >[number];

const deleted = () =>
  api.deleteAttachment.mock.calls.map(([vars]) => vars.path.attachment_id);

const drop = (target: Element, files: File[]) =>
  fireEvent.drop(target, { dataTransfer: { files, types: ["Files"] } });

const bodies = () => api.update.mock.calls.map(([vars]) => vars.body);

async function editTitle(value: string) {
  fireEvent.click(screen.getByTitle("Edit title"));
  const field = screen.getByLabelText("Title");
  fireEvent.change(field, { target: { value } });
  return field;
}

// jsdom has no layout, which the editor asks for when it scrolls to the cursor.
Range.prototype.getClientRects = () => [] as unknown as DOMRectList;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  for (const fn of [
    api.update,
    api.complete,
    api.reopen,
    api.deleteAttachment,
    api.upload,
  ]) {
    fn.mockReset();
    fn.mockResolvedValue(api.task);
  }
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("TaskDetailDialogController", () => {
  it("saves the title on Enter and when the field loses focus", async () => {
    await mount();

    fireEvent.keyDown(await editTitle("Write the report"), { key: "Enter" });
    await waitFor(() =>
      expect(bodies()).toEqual([{ title: "Write the report" }]),
    );

    fireEvent.blur(await editTitle("Write the final report"));
    await waitFor(() =>
      expect(bodies()).toEqual([
        { title: "Write the report" },
        { title: "Write the final report" },
      ]),
    );
  });

  it("puts the title back on Escape or when emptied, and Escape in the field keeps the task open", async () => {
    const { onOpenChange } = await mount();

    const field = await editTitle("Something else");
    fireEvent.keyDown(field, { key: "Escape" });
    expect(screen.getByTitle("Edit title").textContent).toBe("Write report");
    fireEvent.click(screen.getByTitle("Edit title"));
    expect((screen.getByLabelText("Title") as HTMLTextAreaElement).value).toBe(
      "Write report",
    );
    fireEvent.keyDown(screen.getByLabelText("Title"), { key: "Escape" });

    fireEvent.blur(await editTitle("   "));
    expect(screen.getByTitle("Edit title").textContent).toBe("Write report");

    await flush();
    expect(api.update).not.toHaveBeenCalled();
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("saves a title still being edited exactly once when the task is closed", async () => {
    const { onOpenChange } = await mount();

    await editTitle("Write the report");
    fireEvent.click(screen.getByRole("button", { name: "Close" }));

    expect(onOpenChange).toHaveBeenCalledWith(false);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() =>
      expect(bodies()).toEqual([{ title: "Write the report" }]),
    );
    await flush();
    expect(api.update).toHaveBeenCalledTimes(1);
  });

  it("shows links by their short name, opening in a new tab", async () => {
    await mount(makeTask({ description: "Spec at https://x.se/spec." }));
    await editor();

    const link = screen.getByRole("link", { name: "x.se/spec" });
    expect(link.getAttribute("href")).toBe("https://x.se/spec");
    expect(link.getAttribute("title")).toBe("https://x.se/spec");
    expect(link.getAttribute("target")).toBe("_blank");
  });

  it("deletes an image that isn't in the text at once, and leaves the text alone", async () => {
    await mount(
      makeTask({ description: "Screenshot below", attachments: [image("a1")] }),
    );
    await editor();

    fireEvent.click(
      await screen.findByRole("button", { name: "Remove image" }),
    );

    await waitFor(() => expect(deleted()).toEqual(["a1"]));
    expect(api.update).not.toHaveBeenCalled();
  });

  it("deletes an image taken out of the text only when the task is closed, so it can be put back", async () => {
    const text = "Before\n![shot.png](attachment:a1)\nAfter";
    await mount(makeTask({ description: text, attachments: [image("a1")] }));
    const view = await editor();

    fireEvent.click(
      await screen.findByRole("button", { name: "Remove image" }),
    );
    await waitFor(() =>
      expect(bodies()).toEqual([{ description: "Before\nAfter" }]),
    );
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(written(view)).toBe(text);
    await waitFor(() => expect(bodies()[1]).toEqual({ description: text }));

    fireEvent.click(
      await screen.findByRole("button", { name: "Remove image" }),
    );
    await flush();
    expect(api.deleteAttachment).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(deleted()).toEqual(["a1"]));
  });

  it("never deletes an image that's still in the text when the task is closed", async () => {
    await mount(
      makeTask({
        description: "![shot.png](attachment:a1) ![shot.png](attachment:a2)",
        attachments: [image("a1"), image("a2")],
      }),
    );
    const view = await editor();
    view.commands.deleteRange({ from: 1, to: 2 });
    await waitFor(() => expect(api.update).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole("button", { name: "Close" }));

    await waitFor(() => expect(deleted()).toEqual(["a1"]));
    await flush();
    expect(deleted()).toEqual(["a1"]);
  });

  it("ticks off a line, and shows dates in brackets as they're written", async () => {
    await mount(
      makeTask({
        description: "[2026-12-26] Started\n\n- [ ] Tape\n- [ ] Paint",
      }),
    );
    const view = await editor();

    expect(view.view.dom.textContent).toContain("[2026-12-26] Started");
    fireEvent.click(screen.getByRole("checkbox", { name: "Paint" }));

    await waitFor(() =>
      expect(bodies()).toEqual([
        { description: "[2026-12-26] Started\n\n- [ ] Tape\n- [x] Paint" },
      ]),
    );
  });

  it("keeps the image when the text without it couldn't be saved", async () => {
    await mount(
      makeTask({
        description: "![shot.png](attachment:a1)",
        attachments: [image("a1")],
      }),
    );
    await editor();
    api.update.mockRejectedValue(new Error("offline"));

    fireEvent.click(
      await screen.findByRole("button", { name: "Remove image" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Close" }));

    await waitFor(() => expect(api.update).toHaveBeenCalled());
    await flush();
    expect(api.deleteAttachment).not.toHaveBeenCalled();
  });

  it("saves the description when it's left, and Escape leaves it without closing the task", async () => {
    const { onOpenChange } = await mount(
      makeTask({ description: "Old notes" }),
    );
    const view = await editor();

    view.view.focus();
    view.commands.insertContentAt({ from: 1, to: 4 }, "New");
    await flush();
    expect(api.update).not.toHaveBeenCalled();
    fireEvent.keyDown(view.view.dom, { key: "Escape" });

    await waitFor(() =>
      expect(bodies()).toEqual([{ description: "New notes" }]),
    );
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("leaves a description written in another way alone until something in it is changed", async () => {
    await mount(makeTask({ description: "1) One\n\nTwo" }));
    const view = await editor();

    // An empty line at the end is nothing to save.
    view.chain().focus("end").splitBlock().run();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await flush();
    expect(api.update).not.toHaveBeenCalled();
  });

  it("saves the description once when the task is closed while it's edited", async () => {
    await mount(makeTask({ description: "Old notes" }));
    const view = await editor();

    view.view.focus();
    view.commands.insertContentAt({ from: 1, to: 4 }, "New");
    fireEvent.click(screen.getByRole("button", { name: "Close" }));

    await waitFor(() =>
      expect(bodies()).toEqual([{ description: "New notes" }]),
    );
    await flush();
    expect(api.update).toHaveBeenCalledTimes(1);
  });

  it("adds an image dropped on the task, and saves only once it's uploaded", async () => {
    let uploaded = (_: { id: string }) => {};
    api.upload.mockReturnValue(
      new Promise((resolve) => {
        uploaded = resolve;
      }),
    );
    await mount(makeTask({ description: "Notes" }));
    const view = await editor();

    drop(screen.getByText("Status"), [
      new File(["x"], "shot.png", { type: "image/png" }),
    ]);
    expect(await screen.findByAltText("shot.png")).toBeTruthy();
    expect(screen.getByText("Uploading…")).toBeTruthy();
    expect(written(view)).toMatch(
      /^Notes\n\n!\[shot\.png\]\(attachment:pending:.+\)$/,
    );
    await flush();
    expect(api.update).not.toHaveBeenCalled();

    uploaded({ id: "a9" });
    await waitFor(() =>
      expect(bodies()).toEqual([
        { description: "Notes\n\n![shot.png](attachment:a9)" },
      ]),
    );
    expect(screen.queryByText("Uploading…")).toBeNull();
    expect(api.upload.mock.calls[0][0].path).toEqual({ task_id: "t1" });
  });

  it("leaves no trace of an image that couldn't be uploaded, or a file that isn't one", async () => {
    api.upload.mockRejectedValue(new Error("too large"));
    await mount(makeTask({ description: "Notes" }));
    const view = await editor();

    drop(screen.getByText("Status"), [
      new File(["x"], "notes.pdf", { type: "application/pdf" }),
    ]);
    expect(api.upload).not.toHaveBeenCalled();
    expect(written(view)).toBe("Notes");

    drop(screen.getByText("Status"), [
      new File(["x"], "shot.png", { type: "image/png" }),
    ]);
    await waitFor(() => expect(written(view)).not.toContain("attachment"));
    await flush();
    expect(api.update).not.toHaveBeenCalled();
  });

  it("changes a crop or a width in the text, and shows what's written elsewhere meanwhile", async () => {
    await mount(
      makeTask({
        description: "![shot.png|200](attachment:a1)",
        attachments: [image("a1")],
      }),
    );
    const view = await editor();

    fireEvent.keyDown(
      await screen.findByRole("separator", { name: "Image width" }),
      { key: "ArrowLeft" },
    );

    // jsdom has no layout, so the image is 0 wide and stops at the smallest.
    await waitFor(() =>
      expect(bodies()).toEqual([
        { description: "![shot.png|80](attachment:a1)" },
      ]),
    );
    expect(written(view)).toBe("![shot.png|80](attachment:a1)");
  });

  it("offers every empty property and saves a quick due date as that day at UTC midnight", async () => {
    await mount();

    expect(await screen.findByText(/^Add a description/)).toBeTruthy();
    expect(screen.getByText("No project")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Add due date" }));
    fireEvent.click(await screen.findByRole("button", { name: /^Tomorrow/ }));

    await waitFor(() => expect(api.update).toHaveBeenCalledTimes(1));
    expect(bodies()[0].due_date.toISOString()).toBe("2026-10-22T00:00:00.000Z");
  });

  it("completes an open task and reopens a done one", async () => {
    await mount();
    fireEvent.click(screen.getByRole("button", { name: /Mark as done/ }));
    await waitFor(() => expect(api.complete).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("button", { name: /Reopen/ })).toBeNull();
    cleanup();

    await mount(
      makeTask({ status: "done", completed_at: new Date(2026, 9, 20, 9) }),
    );
    expect(screen.queryByRole("button", { name: /Mark as done/ })).toBeNull();
    expect(screen.getByText("20 Oct 2026, 09:00")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Reopen/ }));
    await waitFor(() => expect(api.reopen).toHaveBeenCalledTimes(1));
  });

  it("reopens a done task before moving it to another open status", async () => {
    await mount(makeTask({ status: "done" }));

    const trigger = screen.getByRole("button", { name: "Status: Done" });
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Doing" }));

    await waitFor(() => expect(api.update).toHaveBeenCalledTimes(1));
    expect(api.reopen).toHaveBeenCalledTimes(1);
    expect(api.reopen.mock.invocationCallOrder[0]).toBeLessThan(
      api.update.mock.invocationCallOrder[0],
    );
    expect(bodies()).toEqual([{ status: "in_progress" }]);
    expect(api.complete).not.toHaveBeenCalled();
  });

  it("marks a task done through complete, so a routine gets its next occurrence", async () => {
    await mount();

    fireEvent.pointerDown(
      screen.getByRole("button", { name: "Status: To do" }),
      {
        button: 0,
        ctrlKey: false,
      },
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: "Done" }));

    await waitFor(() => expect(api.complete).toHaveBeenCalledTimes(1));
    expect(api.update).not.toHaveBeenCalled();
  });
});

describe("Who does it", () => {
  const sent = () => api.update.mock.calls.map(([{ body }]) => body);

  it("is chosen in the properties", async () => {
    await mount(makeTask({ assignee: "me" }));
    fireEvent.keyDown(screen.getByRole("button", { name: "Who does it: Me" }), {
      key: "Enter",
    });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Claude" }));
    await waitFor(() => expect(sent()).toEqual([{ assignee: "claude" }]));
  });

  it("goes back to Claude with the answer in the notes", async () => {
    await mount(
      makeTask({
        assignee: "me",
        description: "Near the station",
        returned_reason: "How many?",
      }),
    );
    fireEvent.change(screen.getByLabelText("Answer Claude"), {
      target: { value: " Four " },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Give it to Claude again" }),
    );
    await waitFor(() =>
      expect(sent()).toEqual([
        {
          assignee: "claude",
          description: "Near the station\n\nHow many?\nFour",
        },
      ]),
    );
  });

  it("stays with the user when they keep it", async () => {
    await mount(makeTask({ assignee: "me", returned_reason: "How many?" }));
    fireEvent.click(screen.getByRole("button", { name: "I'll do it" }));
    await waitFor(() => expect(sent()).toEqual([{ assignee: "me" }]));
  });
});
