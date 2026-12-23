import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@bessel/ui/components/alert-dialog";
import { Button } from "@bessel/ui/components/button";
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@bessel/ui/components/command";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@bessel/ui/components/dialog";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@bessel/ui/components/sheet";
import { screen } from "storybook/test";
import preview from "#.storybook/preview";
import { LONG_TEXT, LONG_WORD } from "./text";

const meta = preview.meta({ title: "UI/Dialogs" });

const dialog = (title: string, body: React.ReactNode) => (
  <Dialog open>
    <DialogContent>
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>{title}</DialogDescription>
      </DialogHeader>
      {body}
      <DialogFooter>
        <Button variant="secondary">Cancel</Button>
        <Button>Save</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
);

export const Plain = meta.story({
  render: () => dialog("Rename the project", <p>Everything in it stays.</p>),
});

export const LongWords = meta.story({
  render: () => dialog(LONG_WORD, <p>{LONG_WORD}</p>),
});

export const TallerThanTheScreen = meta.story({
  render: () =>
    dialog(
      "Terms",
      <div>
        {Array.from({ length: 60 }, (_, i) => (
          <p key={String(i)}>{LONG_TEXT}</p>
        ))}
      </div>,
    ),
});

const confirm = (size: "default" | "sm", text: string) => (
  <AlertDialog open>
    <AlertDialogContent size={size}>
      <AlertDialogHeader>
        <AlertDialogTitle>{text}</AlertDialogTitle>
        <AlertDialogDescription>
          {text} It can't be undone.
        </AlertDialogDescription>
      </AlertDialogHeader>
      <AlertDialogFooter>
        <AlertDialogCancel>Cancel</AlertDialogCancel>
        <AlertDialogAction variant="destructive">Delete</AlertDialogAction>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>
);

export const Confirm = meta.story({
  render: () => confirm("default", "Delete the project?"),
});

export const ConfirmSmall = meta.story({
  render: () => confirm("sm", "Delete it?"),
});

export const ConfirmLongWords = meta.story({
  render: () => confirm("default", LONG_WORD),
});

export const ConfirmSmallLongWords = meta.story({
  render: () => confirm("sm", LONG_WORD),
});

const sheet = (side: "left" | "right" | "bottom") => (
  <Sheet open>
    <SheetContent side={side}>
      <SheetHeader>
        <SheetTitle>{LONG_TEXT}</SheetTitle>
        <SheetDescription>{LONG_WORD}</SheetDescription>
      </SheetHeader>
    </SheetContent>
  </Sheet>
);

export const SheetRight = meta.story({ render: () => sheet("right") });
export const SheetLeft = meta.story({ render: () => sheet("left") });
export const SheetBottom = meta.story({ render: () => sheet("bottom") });

const palette = () => (
  <CommandDialog open>
    <CommandInput placeholder="Go to" />
    <CommandList>
      <CommandEmpty>Nothing matches</CommandEmpty>
      <CommandGroup heading="Pages">
        <CommandItem>Today</CommandItem>
        <CommandItem>{LONG_TEXT}</CommandItem>
        <CommandItem>{LONG_WORD}</CommandItem>
      </CommandGroup>
    </CommandList>
  </CommandDialog>
);

export const CommandPalette = meta.story({
  render: palette,
  play: async () => {
    await screen.findByText("Today");
  },
});

export const CommandPaletteWithoutMatch = meta.story({
  // cmdk keeps its list box even when there is nothing to choose.
  parameters: { a11y: { test: "todo" } },
  render: palette,
  play: async ({ userEvent }) => {
    await userEvent.type(await screen.findByPlaceholderText("Go to"), "zzz");
    await screen.findByText("Nothing matches");
  },
});
