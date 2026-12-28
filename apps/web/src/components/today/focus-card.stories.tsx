import preview from "#.storybook/preview";
import { FocusCard } from "./focus-card";

const meta = preview.meta({
  component: FocusCard,
  args: {
    title: "Call the dentist",
    why: "They close at three, and the next free time is in March.",
    task: null,
    onComplete: () => {},
    onTomorrow: () => {},
    onLetGo: () => {},
    onAnswer: () => {},
  },
});

export const Call = meta.story({ args: { url: "tel:+4621000000" } });

export const Write = meta.story({
  args: {
    title: "Write a line about next year",
    why: "You decide about the spring on Saturday.",
    asks: "What do you want from next year?",
  },
});

export const LongWords = meta.story({
  args: {
    title: "Unbroken".repeat(12),
    why: "x".repeat(90),
    url: `https://${"long-name-".repeat(6)}site.example.com/`,
    asks: "What do you want from next year, and what would you rather leave behind?",
  },
});
