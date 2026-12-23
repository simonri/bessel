import { useState } from "react";
import preview from "#.storybook/preview";
import {
  Card,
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
      <p className="text-white/60">1 234 kr</p>
    </ChartTooltip>
  ),
});
