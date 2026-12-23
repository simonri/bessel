import type { QuestionSchema, QuestionsResponse } from "@bessel/client";
import { answer } from "#.storybook/api";
import preview from "#.storybook/preview";
import { QuestionsBlock } from "./questions-block";

const question: QuestionSchema = {
  id: "3f1c0f7e-0000-4000-8000-000000000001",
  kind: "question",
  text: "The bike has stood unrepaired since May. Let it go?",
  why: "It is the oldest task you have.",
  options: ["Let it go", "In January", "It's already fixed", "Not sure"],
  multiple: false,
  asked_at: new Date("2026-10-05T05:30:00Z"),
  steps: [],
};

const step = {
  task_id: "3f1c0f7e-0000-4000-8000-000000000009",
  task_title: "Repair the bike",
  day: null,
};

const open = (...questions: QuestionSchema[]) =>
  answer<QuestionsResponse>("/v1/questions", { questions });

const meta = preview.meta({ component: QuestionsBlock });

export const Question = meta.story({
  beforeEach: ({ msw }) =>
    msw.use(
      open(question, { ...question, id: `${question.id.slice(0, -1)}2` }),
    ),
  play: async ({ canvas }) => {
    await canvas.findByText(question.text);
  },
});

export const DoesItAtOnce = meta.story({
  beforeEach: ({ msw }) =>
    msw.use(
      open({
        ...question,
        steps: [
          { ...step, option: "Let it go", do: "drop" },
          {
            ...step,
            option: "In January",
            do: "move",
            day: new Date("2027-01-08T00:00:00Z"),
          },
          { ...step, option: "It's already fixed", do: "done" },
        ],
      }),
    ),
  play: async ({ canvas }) => {
    await canvas.findByText("Moves the task to 8 Jan");
  },
});

export const LongWords = meta.story({
  beforeEach: ({ msw }) =>
    msw.use(
      open({
        ...question,
        text: "Unbroken".repeat(20),
        options: ["Unbroken".repeat(12), "No"],
        steps: [
          {
            ...step,
            task_title: "Unbroken".repeat(30),
            option: "No",
            do: "done",
          },
        ],
      }),
    ),
  play: async ({ canvas }) => {
    await canvas.findByText("Ticks off the task");
  },
});
