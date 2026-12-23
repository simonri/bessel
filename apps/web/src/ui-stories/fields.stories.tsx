import { Checkbox } from "@bessel/ui/components/checkbox";
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from "@bessel/ui/components/combobox";
import { Input } from "@bessel/ui/components/input";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@bessel/ui/components/input-group";
import { Label } from "@bessel/ui/components/label";
import {
  NativeSelect,
  NativeSelectOption,
} from "@bessel/ui/components/native-select";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@bessel/ui/components/select";
import { Switch } from "@bessel/ui/components/switch";
import { Textarea } from "@bessel/ui/components/textarea";
import { Search } from "lucide-react";
import { expect, screen } from "storybook/test";
import preview from "#.storybook/preview";
import { LONG_TEXT, LONG_WORD } from "./text";

const meta = preview.meta({ title: "UI/Fields" });

export const Empty = meta.story({
  render: () => (
    <div className="flex flex-col gap-3">
      <Label htmlFor="name">Name</Label>
      <Input id="name" placeholder="What is it called?" />
      <Textarea aria-label="Notes" placeholder="Notes" />
      <InputGroup>
        <InputGroupInput aria-label="Search" placeholder="Search" />
        <InputGroupAddon>
          <Search />
        </InputGroupAddon>
      </InputGroup>
    </div>
  ),
});

export const LongValues = meta.story({
  render: () => (
    <div className="flex flex-col gap-3">
      <Label htmlFor="long">{LONG_TEXT}</Label>
      <Input id="long" defaultValue={LONG_WORD} />
      <Textarea aria-label="Notes" defaultValue={LONG_WORD} />
      <NativeSelect aria-label="Pick one">
        <NativeSelectOption value="long">{LONG_TEXT}</NativeSelectOption>
      </NativeSelect>
      <Select defaultValue="long">
        <SelectTrigger aria-label="Choose">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="long">{LONG_TEXT}</SelectItem>
        </SelectContent>
      </Select>
    </div>
  ),
});

export const InvalidAndDisabled = meta.story({
  render: () => (
    <div className="flex flex-col gap-3">
      <Input aria-label="Wrong" aria-invalid defaultValue="Not a number" />
      <Input aria-label="Locked" disabled defaultValue="Can't be changed" />
      <Textarea
        aria-label="Locked notes"
        disabled
        defaultValue="Neither can this"
      />
    </div>
  ),
});

export const OnAndOff = meta.story({
  render: () => (
    <div className="flex flex-wrap items-center gap-4">
      <Checkbox aria-label="Off" />
      <Checkbox aria-label="On" defaultChecked />
      <Checkbox aria-label="Some" checked="indeterminate" />
      <Checkbox aria-label="Locked" disabled />
      <Switch aria-label="Off" />
      <Switch aria-label="On" defaultChecked />
      <Switch aria-label="Small" size="sm" defaultChecked />
      <Switch aria-label="Locked" disabled />
    </div>
  ),
});

export const OpenSelect = meta.story({
  // Radix hides the page behind an open list, with the closed control still in it.
  parameters: { a11y: { test: "todo" } },
  render: () => (
    <Select defaultOpen defaultValue="short">
      <SelectTrigger aria-label="Choose" className="w-40">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="short">Short</SelectItem>
        <SelectItem value="long">{LONG_TEXT}</SelectItem>
        <SelectItem value="word">{LONG_WORD}</SelectItem>
      </SelectContent>
    </Select>
  ),
  play: async () => {
    await screen.findByRole("listbox");
  },
});

const CHOICES = ["Groceries", "Travel", LONG_TEXT, LONG_WORD];

const picker = () => (
  <Combobox items={CHOICES}>
    <ComboboxInput aria-label="Category" placeholder="Category" />
    <ComboboxContent>
      <ComboboxEmpty>Nothing matches</ComboboxEmpty>
      <ComboboxList>
        {(choice: string) => (
          <ComboboxItem key={choice} value={choice}>
            {choice}
          </ComboboxItem>
        )}
      </ComboboxList>
    </ComboboxContent>
  </Combobox>
);

export const OpenCombobox = meta.story({
  render: picker,
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByLabelText("Category"));
    await screen.findByRole("option", { name: "Travel" });
  },
});

export const ComboboxWithoutMatch = meta.story({
  render: picker,
  play: async ({ canvas, userEvent }) => {
    await userEvent.type(canvas.getByLabelText("Category"), "zzz");
    await screen.findByText("Nothing matches");
  },
});

/** Every kind of field, pressed one after another: they all light up the same way. */
export const Focused = meta.story({
  render: () => (
    <div className="flex flex-col gap-3">
      <Input aria-label="Line" placeholder="Line" />
      <Textarea aria-label="Lines" placeholder="Lines" />
      <Select defaultValue="a">
        <SelectTrigger aria-label="Select">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="a">A</SelectItem>
        </SelectContent>
      </Select>
      <NativeSelect aria-label="Native select" className="w-full">
        <NativeSelectOption value="a">A</NativeSelectOption>
      </NativeSelect>
      <InputGroup>
        <InputGroupInput aria-label="Group" placeholder="Group" />
        <InputGroupAddon>
          <Search />
        </InputGroupAddon>
      </InputGroup>
    </div>
  ),
  play: async ({ canvas, userEvent }) => {
    const looks = [];
    for (const name of ["Line", "Lines", "Select", "Native select", "Group"]) {
      await userEvent.tab();
      const field = canvas.getByLabelText(name);
      await expect(field).toHaveFocus();
      const box = field.closest("[data-slot=input-group]") ?? field;
      await Promise.all(box.getAnimations().map((a) => a.finished));
      const { borderColor, boxShadow, backgroundColor } = getComputedStyle(box);
      looks.push({ borderColor, boxShadow, backgroundColor });
    }
    for (const look of looks) await expect(look).toEqual(looks[0]);
  },
});
