import type { BriefingItem } from "@bessel/client";
import preview from "#.storybook/preview";
import { BriefingCard } from "./briefing-block";

const bill: BriefingItem = {
  id: "3f1c0f7e-0000-4000-8000-000000000001",
  title: "Pay the phone bill, 299 kr",
  why: "A late fee from Friday",
  task_id: "3f1c0f7e-0000-4000-8000-000000000009",
  url: "https://www.example.com/pay",
  moves_task: true,
};

const meta = preview.meta({
  component: BriefingCard,
  args: {
    items: [],
    closing: null,
    pending: false,
    onSettle: () => {},
    onOpenTask: () => {},
  },
});

export const ThreeThings = meta.story({
  args: {
    items: [
      bill,
      {
        ...bill,
        id: `${bill.id.slice(0, -1)}2`,
        title: "Answer the landlord about the lock",
        why: "The locksmith is booked on Monday",
        url: null,
        moves_task: false,
      },
      {
        ...bill,
        id: `${bill.id.slice(0, -1)}3`,
        title: "Cancel the trial",
        why: "Becomes 1,200 kr a year on Sunday",
        task_id: null,
        moves_task: false,
      },
    ],
    closing: "The rest is looked after. Next is the dentist on Tuesday.",
  },
});

export const LongWords = meta.story({
  args: {
    items: [
      {
        ...bill,
        title: "Unbroken".repeat(12),
        why: "x".repeat(90),
        url: `https://${"long-name-".repeat(6)}site.example.com/`,
      },
    ],
    closing: "y".repeat(90),
  },
});
