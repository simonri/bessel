import { Button } from "@bessel/ui/components/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@bessel/ui/components/empty";
import { Kbd, KbdGroup } from "@bessel/ui/components/kbd";
import { Skeleton } from "@bessel/ui/components/skeleton";
import { Spinner } from "@bessel/ui/components/spinner";
import { Inbox } from "lucide-react";
import { toast } from "sonner";
import { screen } from "storybook/test";
import preview from "#.storybook/preview";
import { LONG_TEXT, LONG_WORD } from "./text";

const meta = preview.meta({ title: "UI/Feedback" });

export const Loading = meta.story({
  render: () => (
    <div className="flex flex-col gap-3">
      <Spinner />
      <Skeleton className="h-4 w-2/3" />
      <Skeleton className="h-20 w-full" />
    </div>
  ),
});

const empty = (text: string) => (
  <Empty>
    <EmptyHeader>
      <EmptyMedia variant="icon">
        <Inbox />
      </EmptyMedia>
      <EmptyTitle>{text}</EmptyTitle>
      <EmptyDescription>{text}</EmptyDescription>
    </EmptyHeader>
    <EmptyContent>
      <Button size="sm">Add one</Button>
    </EmptyContent>
  </Empty>
);

export const NothingYet = meta.story({ render: () => empty("Nothing yet") });
export const NothingYetLongWords = meta.story({
  render: () => empty(LONG_WORD),
});

export const Keys = meta.story({
  render: () => (
    <KbdGroup>
      <Kbd>Ctrl</Kbd>
      <Kbd>K</Kbd>
    </KbdGroup>
  ),
});

/** Every story has the app's own toaster around it, so only the messages are needed. */
export const Messages = meta.story({
  render: () => <p>Messages show in the corner</p>,
  play: async () => {
    toast.success("Saved");
    toast.error(LONG_TEXT, {
      description: LONG_WORD,
      action: { label: "Try again", onClick: () => {} },
    });
    await screen.findByText(LONG_TEXT);
  },
});
