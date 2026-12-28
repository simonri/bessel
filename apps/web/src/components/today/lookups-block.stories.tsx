import type {
  ListClosedLookupsResponses,
  ListLookupsResponses,
  LookupSchema,
} from "@bessel/client";
import { screen } from "storybook/test";
import { answer } from "#.storybook/api";
import preview from "#.storybook/preview";
import { EarlierLookupsDialog, LookupDialog } from "./lookup-dialogs";
import { LookupsBlock } from "./lookups-block";

const at = new Date("2026-10-05T05:30:00Z");
const nothingMore = {
  details: null,
  sources: [],
  unsure: null,
  next_step: null,
  reminder: null,
  done: false,
  tasks: [],
};
const base: LookupSchema = {
  id: "3f1c0f7e-0000-4000-8000-000000000001",
  question: "When does the low price of my phone plan end?",
  state: "waiting",
  new: false,
  turn: 1,
  tries: 0,
  entries: [
    {
      ...nothingMore,
      kind: "asked",
      text: "When does the low price of my phone plan end?",
      at: new Date("2026-10-04T18:00:00Z"),
    },
  ],
  created_at: new Date("2026-10-04T18:00:00Z"),
  closed_at: null,
};
const answered: LookupSchema = {
  ...base,
  state: "answered",
  new: true,
  entries: [
    ...base.entries,
    {
      ...nothingMore,
      kind: "found",
      text: "On 14 March. After that it costs 199 kr a month instead of 109.",
      details:
        "| Price | Now | After |\n| --- | --- | --- |\n| A month | 109 kr | 199 kr |",
      sources: [
        { label: "The contract in the mail from 1 January, page 2", url: null },
        { label: "The operator's prices", url: "https://example.com/prices" },
      ],
      unsure: "Whether the price differs for those who are under 26.",
      reminder: {
        title: "Switch phone plan",
        due: new Date("2027-02-28"),
        task_id: "3f1c0f7e-0000-4000-8000-000000000009",
      },
      at,
    },
  ],
};
const stuck: LookupSchema = {
  ...base,
  question: "Which tyres did we put on last time?",
  state: "stuck",
  new: true,
  tries: 3,
  entries: [
    ...base.entries,
    {
      ...nothingMore,
      kind: "missing",
      text: "No receipt in your mail or among your documents. The garage may know.",
      at,
    },
  ],
};
const complaint: LookupSchema = {
  ...base,
  question: "The morning report is too long, I never get to the end",
  state: "answered",
  new: true,
  entries: [
    ...base.entries,
    {
      ...nothingMore,
      kind: "found",
      done: true,
      text: "It is at most 80 words from tomorrow, and the weather is gone.",
      tasks: [
        {
          task_id: "3f1c0f7e-0000-4000-8000-000000000010",
          title: "Let the report be folded on Today",
        },
      ],
      at,
    },
  ],
};
const long: LookupSchema = {
  ...answered,
  question: "Unbroken".repeat(12),
  entries: [
    ...base.entries,
    {
      ...nothingMore,
      kind: "found",
      text: "x".repeat(200),
      details: "z".repeat(200),
      unsure: "w".repeat(90),
      sources: [{ label: "y".repeat(90), url: "https://example.com" }],
      at,
    },
    { ...nothingMore, kind: "asked", text: "q".repeat(90), at },
  ],
};
const ids = (lookups: LookupSchema[]) =>
  lookups.map((lookup, i) => ({ ...lookup, id: `lookup-${i}` }));

const lookups = (open: LookupSchema[], closed = 0) =>
  answer<ListLookupsResponses[200]>("/v1/lookups", { open: ids(open), closed });

const meta = preview.meta({ component: LookupsBlock });
const nothing = () => {};

export const WithAnswers = meta.story({
  beforeEach: ({ msw }) =>
    msw.use(
      lookups(
        [
          answered,
          complaint,
          stuck,
          { ...base, tries: 1 },
          base,
          { ...base, tries: 2 },
        ],
        4,
      ),
    ),
  play: async ({ canvas }) => {
    await canvas.findByText("New answer");
    await canvas.findByText("Show all 6");
  },
});

export const Empty = meta.story({
  beforeEach: ({ msw }) => msw.use(lookups([])),
});

export const LongWords = meta.story({
  beforeEach: ({ msw }) =>
    msw.use(lookups([long, { ...long, state: "stuck" }])),
  play: async ({ canvas }) => void (await canvas.findAllByText(/^Unbroken/)),
});

export const Answer = meta.story({
  render: () => <LookupDialog lookup={answered} onClose={nothing} />,
  play: async () => void (await screen.findByRole("dialog")),
});

export const Complaint = meta.story({
  render: () => <LookupDialog lookup={complaint} onClose={nothing} />,
  play: async () => void (await screen.findByRole("dialog")),
});

export const NotFound = meta.story({
  render: () => <LookupDialog lookup={stuck} onClose={nothing} />,
  play: async () => void (await screen.findByRole("dialog")),
});

export const LongConversation = meta.story({
  render: () => (
    <LookupDialog
      lookup={{
        ...long,
        entries: Array.from({ length: 6 }, (_, i) =>
          long.entries.map((entry) => ({
            ...entry,
            at: new Date(+at + i * 60_000),
          })),
        ).flat(),
      }}
      onClose={nothing}
    />
  ),
  play: async () => void (await screen.findByRole("dialog")),
});

export const Earlier = meta.story({
  render: () => <EarlierLookupsDialog onOpen={nothing} onClose={nothing} />,
  beforeEach: ({ msw }) =>
    msw.use(
      answer<ListClosedLookupsResponses[200]>("/v1/lookups/closed", {
        items: ids([answered, long]).map((lookup) => ({
          ...lookup,
          state: "closed",
          closed_at: at,
        })),
        total_count: 60,
      }),
    ),
  play: async () =>
    void (await screen.findByText("58 more. Search to find them.")),
});

export const NoEarlier = meta.story({
  render: () => <EarlierLookupsDialog onOpen={nothing} onClose={nothing} />,
  beforeEach: ({ msw }) =>
    msw.use(
      answer<ListClosedLookupsResponses[200]>("/v1/lookups/closed", {
        items: [],
        total_count: 0,
      }),
    ),
  play: async () => void (await screen.findByText("Nothing here yet.")),
});
