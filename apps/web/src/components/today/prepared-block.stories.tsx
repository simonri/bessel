import type {
  ListPreparedWorkResponses,
  PreparedWorkSchema,
} from "@bessel/client";
import { screen } from "storybook/test";
import { answer } from "#.storybook/api";
import preview from "#.storybook/preview";
import { PreparedBlock } from "./prepared-block";

const work: PreparedWorkSchema = {
  id: "3f1c0f7e-0000-4000-8000-000000000001",
  title: "Three hosts, compared",
  why: "The contract runs out on Friday",
  next_step: "Pick a host",
  result:
    "**Take the second one.**\n\n| Host | Price |\n| --- | --- |\n| First | 90 kr |\n| Second | 60 kr |",
  unsure: null,
  private: false,
  task_id: null,
  created_at: new Date("2026-10-05T05:30:00Z"),
};

const prepared = (list: ListPreparedWorkResponses[200]) =>
  answer<ListPreparedWorkResponses[200]>("/v1/prepared", list);

const meta = preview.meta({ component: PreparedBlock });

export const Ready = meta.story({
  beforeEach: ({ msw }) =>
    msw.use(
      prepared({
        ready: [
          work,
          {
            ...work,
            id: "3f1c0f7e-0000-4000-8000-000000000002",
            private: true,
          },
        ],
        being_redone: 1,
      }),
    ),
  play: async ({ canvas }) => {
    await canvas.findByText(work.title);
  },
});

export const LongWords = meta.story({
  beforeEach: ({ msw }) =>
    msw.use(
      prepared({
        ready: [{ ...work, title: "Unbroken".repeat(12), why: "x".repeat(90) }],
        being_redone: 0,
      }),
    ),
  play: async ({ canvas }) => {
    await canvas.findByText(/^Unbroken/);
  },
});

export const Open = meta.story({
  beforeEach: ({ msw }) =>
    msw.use(prepared({ ready: [work], being_redone: 0 })),
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByText(work.title));
    await screen.findByRole("dialog");
  },
});

export const OpenWithLongWords = meta.story({
  beforeEach: ({ msw }) =>
    msw.use(
      prepared({
        ready: [
          {
            ...work,
            title: "Unbroken".repeat(12),
            why: "x".repeat(90),
            next_step: "y".repeat(90),
            result: `${"z".repeat(90)}\n\n${work.result}`,
            unsure: "w".repeat(90),
          },
        ],
        being_redone: 0,
      }),
    ),
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByText(/^Unbroken/));
    await screen.findByRole("dialog");
  },
});
