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
    skipQuestionMutation: () => ({
      mutationFn: async ({ path }: { path: { question_id: string } }) => {
        api.skipped.push(path.question_id);
        drop(path.question_id);
      },
    }),
  };
});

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
});
