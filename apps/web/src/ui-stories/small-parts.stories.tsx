import { ROW_PICKED, ROW_STYLE } from "@bessel/ui/lib/control-style";
import { Clock, MapPin, Star } from "lucide-react";
import { useState } from "react";
import preview from "#.storybook/preview";
import {
  Badge,
  Chip,
  Disc,
  Field,
  FoldArrow,
  OptionSelect,
  RemovableChip,
  TextInput,
} from "@/components/ui-kit";
import { cn } from "@/lib/utils";
import { LONG_TEXT, LONG_WORD } from "./text";

const meta = preview.meta({ title: "UI/Small parts" });

const TONES = ["neutral", "accent", "success", "warning", "danger"] as const;
const PHOTO =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='64' height='64'%3E%3Crect width='64' height='64' fill='%2335506b'/%3E%3C/svg%3E";

export const Badges = meta.story({
  render: () => (
    <div className="flex flex-wrap items-center gap-2">
      {TONES.map((tone) => (
        <Badge key={tone} tone={tone}>
          {tone}
        </Badge>
      ))}
      <Badge>
        <Clock />
        With an icon
      </Badge>
    </div>
  ),
});

function Filters() {
  const [picked, setPicked] = useState("All");
  return (
    <div className="flex flex-wrap items-center gap-1">
      {["All", "Friends", "Work", LONG_WORD].map((name) => (
        <Chip
          key={name}
          pressed={picked === name}
          onClick={() => setPicked(name)}
        >
          <span className="truncate">{name}</span>
        </Chip>
      ))}
      <Chip>
        <Star />
        Opens something
      </Chip>
    </div>
  );
}

export const Chips = meta.story({
  render: () => (
    <div className="flex flex-col gap-3">
      <Filters />
      <div className="flex flex-wrap items-center gap-1">
        <RemovableChip removeLabel="Remove Friends" onRemove={() => {}}>
          Friends
        </RemovableChip>
        <RemovableChip removeLabel="Remove the long one" onRemove={() => {}}>
          {LONG_WORD}
        </RemovableChip>
      </div>
    </div>
  ),
});

export const Discs = meta.story({
  render: () => (
    <div className="flex flex-wrap items-center gap-3">
      <Disc hue={160}>
        <MapPin />
      </Disc>
      <Disc hue={305}>A</Disc>
      <Disc logo={PHOTO}>L</Disc>
      <Disc small hue={60}>
        1
      </Disc>
    </div>
  ),
});

export const RowsToPress = meta.story({
  render: () => (
    <div className="flex flex-col">
      <button type="button" className={ROW_STYLE}>
        <Disc hue={160}>A</Disc>
        <span className="min-w-0 truncate">{LONG_TEXT}</span>
      </button>
      <button type="button" className={cn(ROW_STYLE, ROW_PICKED)}>
        <Disc hue={305}>B</Disc>
        Picked
      </button>
      <button type="button" className={ROW_STYLE}>
        <FoldArrow open={false} />
        Folded
      </button>
      <button type="button" className={ROW_STYLE}>
        <FoldArrow open />
        Folded out
      </button>
    </div>
  ),
});

export const Fields = meta.story({
  render: () => (
    <div className="grid gap-3 sm:grid-cols-2">
      <Field label="Name">
        {(id) => <TextInput id={id} defaultValue="Alex" />}
      </Field>
      <Field label="Kind">
        <OptionSelect
          aria-label="Kind"
          value="a"
          onChange={() => {}}
          options={[{ value: "a", label: "First" }]}
        />
      </Field>
      <Field label={LONG_TEXT} className="sm:col-span-2">
        {(id) => <TextInput id={id} />}
      </Field>
    </div>
  ),
});
