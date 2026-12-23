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
  questions: [] as { id: string }[],
  answered: [] as unknown[],
  skipped: [] as string[],
  reopened: [] as string[],
}));

vi.mock("@bessel/client", async (importOriginal) => {
  const drop = (id: string) => {
    api.questions = api.questions.filter((q) => q.id !== id);
  };
  return {
    ...(await importOriginal<typeof import("@bessel/client")>()),
    listOpenQuestionsQueryKey: () => ["questions"],
    listOpenQuestionsOptions: () => ({
      queryKey: ["questions"],
      queryFn: async () => ({ questions: api.questions }),
    }),
    answerQuestionMutation: () => ({
      mutationFn: async (call: {
        path: { question_id: string };
        body: unknown;
      }) => {
        api.answered.push([call.path.question_id, call.body]);
        drop(call.path.question_id);
      },
    }),
    reopenQuestionMutation: () => ({
      mutationFn: async ({ path }: { path: { question_id: string } }) => {
        api.reopened.push(path.question_id);
      },
    }),
    skipQuestionMutation: () => ({
      mutationFn: async ({ path }: { path: { question_id: string } }) => {
        api.skipped.push(path.question_id);
        drop(path.question_id);
      },
    }),
  };
});

const toast = vi.hoisted(() => Object.assign(vi.fn(), { error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

const { QuestionsBlock } = await import("./questions-block");

const question = (id: string, extra = {}) => ({
  id,
  kind: "question",
  text: `Question ${id}?`,
  why: null,
  options: ["Yes", "No"],
  multiple: false,
  asked_at: new Date(),
  ...extra,
});
const click = (name: string) =>
  fireEvent.click(screen.getByRole("button", { name }));

function mount(...questions: { id: string }[]) {
  api.questions = questions;
  render(
    <QueryClientProvider client={new QueryClient()}>
      <QuestionsBlock />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  api.answered = [];
  api.skipped = [];
  api.reopened = [];
  toast.mockClear();
});
afterEach(cleanup);

describe("QuestionsBlock", () => {
  it("takes one click to answer, and then asks the next", async () => {
    mount(question("a"), question("b"));
    await screen.findByText("Question a?");
    expect(screen.getByText("1 more")).toBeTruthy();
    click("Yes");
    await screen.findByText("Question b?");
    expect(api.answered).toEqual([["a", { chosen: ["Yes"], note: null }]]);
  });

  it("waits for Answer when several can be true", async () => {
    mount(question("a", { multiple: true }));
    await screen.findByText("Question a?");
    click("Yes");
    click("No");
    click("Yes");
    expect(api.answered).toEqual([]);
    click("Send answer");
    await waitFor(() =>
      expect(api.answered).toEqual([["a", { chosen: ["No"], note: null }]]),
    );
  });

  it("takes one's own words, beside an option too", async () => {
    mount(question("a"));
    await screen.findByText("Question a?");
    click("Write my own answer");
    click("No");
    expect(api.answered).toEqual([]);
    fireEvent.change(screen.getByLabelText("Your own answer"), {
      target: { value: " Not yet " },
    });
    click("Send answer");
    await waitFor(() =>
      expect(api.answered).toEqual([
        ["a", { chosen: ["No"], note: "Not yet" }],
      ]),
    );
  });

  it("lets an idea go", async () => {
    mount(question("a", { kind: "idea" }));
    expect(await screen.findByRole("region", { name: "An idea" })).toBeTruthy();
    click("Don't suggest this");
    await waitFor(() => expect(api.skipped).toEqual(["a"]));
    await waitFor(() => expect(screen.queryByRole("region")).toBeNull());
  });

  describe("when an answer does something to a task", () => {
    const step = {
      option: "Yes",
      task_id: "t",
      task_title: "Film the video",
      do: "move",
      day: new Date("2027-01-08T00:00:00Z"),
    };

    it("says so on the button, then does it, and can be undone", async () => {
      mount(question("a", { steps: [step] }));
      expect(await screen.findByText("Task: “Film the video”")).toBeTruthy();
      fireEvent.click(
        screen.getByRole("button", { name: /^Yes ?Moves the task to 8 Jan$/ }),
      );
      await waitFor(() => expect(toast).toHaveBeenCalled());
      const [text, { action }] = toast.mock.calls[0];
      expect(text).toBe("“Film the video” moved to 8 Jan");
      action.onClick();
      await waitFor(() => expect(api.reopened).toEqual(["a"]));
    });

    it("names the task on each button when there are several", async () => {
      const other = {
        ...step,
        option: "No",
        task_id: "u",
        task_title: "Call the bank",
      };
      mount(
        question("a", {
          steps: [
            { ...step, do: "done", day: null },
            { ...other, do: "drop", day: null },
          ],
        }),
      );
      expect(
        await screen.findByText("Ticks off “Film the video”"),
      ).toBeTruthy();
      expect(screen.getByText("Cancels “Call the bank”")).toBeTruthy();
    });

    it("promises nothing for an answer in one's own words", async () => {
      mount(question("a", { steps: [step] }));
      await screen.findByText("Question a?");
      click("Write my own answer");
      expect(screen.queryByText(/Moves the task/)).toBeNull();
      click("Yes");
      fireEvent.change(screen.getByLabelText("Your own answer"), {
        target: { value: "Not yet" },
      });
      click("Send answer");
      await waitFor(() => expect(api.answered).toHaveLength(1));
      expect(toast).not.toHaveBeenCalled();
    });

    it("says nothing extra when the answer picked has no step", async () => {
      mount(question("a", { steps: [step] }));
      await screen.findByText("Question a?");
      click("No");
      await waitFor(() => expect(api.answered).toHaveLength(1));
      expect(toast).not.toHaveBeenCalled();
    });
  });
});
