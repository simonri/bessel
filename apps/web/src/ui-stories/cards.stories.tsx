import { ROW_STYLE } from "@bessel/ui/lib/control-style";
import { useState } from "react";
import { expect, within } from "storybook/test";
import preview from "#.storybook/preview";
import {
  Card,
  CardList,
  ChartTooltip,
  Meter,
  Panel,
  PanelRow,
  QuietButton,
  Segmented,
} from "@/components/ui-kit";
import { LONG_TEXT } from "./text";

const meta = preview.meta({ title: "UI/Cards" });

const RANGES = [
  { value: "month", label: "Month" },
  { value: "year", label: "Year" },
  { value: "all", label: "All" },
] as const;

function Range({ size }: { size?: "sm" | "default" }) {
  const [value, setValue] = useState<(typeof RANGES)[number]["value"]>("year");
  return (
    <Segmented
      label="Time range"
      value={value}
      onChange={setValue}
      options={RANGES}
      size={size}
    />
  );
}

export const Cards = meta.story({
  render: () => (
    <div className="flex flex-col gap-3">
      <Card title="Title alone">{LONG_TEXT}</Card>
      <Card title="With a picker" action={<Range />}>
        {LONG_TEXT}
      </Card>
      <Card
        title="With a way out"
        action={<QuietButton className="-mr-2.5">Hide</QuietButton>}
      >
        {LONG_TEXT}
      </Card>
      <Card label="Without a title">{LONG_TEXT}</Card>
    </div>
  ),
});

const rows = ["First", "Second", "Last"].map((name) => (
  <li key={name}>
    <button type="button" className={ROW_STYLE}>
      {name}
    </button>
  </li>
));

/** The lit row is as far from the card's bottom as from its sides, and its text starts where the title does. */
export const ListInCard = meta.story({
  render: () => (
    <div className="flex flex-col gap-3">
      <Card title="With a title">
        <CardList>{rows}</CardList>
      </Card>
      <Card label="Without a title">
        <CardList>{rows}</CardList>
      </Card>
    </div>
  ),
  play: async ({ canvas }) => {
    for (const name of ["With a title", "Without a title"]) {
      const card = canvas.getByRole("region", { name });
      const box = card.getBoundingClientRect();
      const lit = within(card).getAllByRole("button");
      const last = lit[lit.length - 1].getBoundingClientRect();
      const side = last.left - box.left;
      await expect(box.right - last.right).toBeCloseTo(side, 1);
      await expect(box.bottom - last.bottom).toBeCloseTo(side, 1);
      if (name === "Without a title")
        await expect(lit[0].getBoundingClientRect().top - box.top).toBeCloseTo(
          side,
          1,
        );
    }
    const start = (text: string) => {
      const range = document.createRange();
      range.selectNodeContents(canvas.getByText(text));
      return range.getBoundingClientRect().left;
    };
    const first = canvas.getAllByText("First")[0];
    const range = document.createRange();
    range.selectNodeContents(first);
    await expect(range.getBoundingClientRect().left).toBeCloseTo(
      start("With a title"),
      1,
    );
  },
});

export const Rows = meta.story({
  render: () => (
    <Panel>
      <PanelRow onClick={() => {}}>Opens something</PanelRow>
      <PanelRow>Only tells you something</PanelRow>
      <PanelRow>
        <span className="min-w-0 truncate">{LONG_TEXT}</span>
      </PanelRow>
    </Panel>
  ),
});

export const Pickers = meta.story({
  render: () => (
    <div className="flex flex-col gap-3">
      <Range />
      <Range size="default" />
    </div>
  ),
});

export const Meters = meta.story({
  render: () => (
    <div className="flex flex-col gap-3">
      <Meter fraction={0} />
      <Meter fraction={0.4} />
      <Meter fraction={0.7} tone="danger" />
      <Meter fraction={1.5} />
    </div>
  ),
});

export const Tooltip = meta.story({
  render: () => (
    <ChartTooltip title="5 Oct 2026">
      <p className="text-soft">1 234 kr</p>
    </ChartTooltip>
  ),
});
