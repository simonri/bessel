import { Button } from "@bessel/ui/components/button";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from "@bessel/ui/components/context-menu";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@bessel/ui/components/dropdown-menu";
import {
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
} from "@bessel/ui/components/hover-card";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@bessel/ui/components/popover";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@bessel/ui/components/tooltip";
import { fireEvent, screen } from "storybook/test";
import preview from "#.storybook/preview";
import { LONG_TEXT, LONG_WORD } from "./text";

/** Each opens from a corner, where there is least room for it. */
const meta = preview.meta({ title: "UI/Floating" });

const corners = (at: (side: string) => React.ReactNode) => (
  <div className="flex justify-between">
    {at("left")}
    {at("right")}
  </div>
);

const menu = (side: string, open: string) => (
  <DropdownMenu key={side} open={side === open} modal={false}>
    <DropdownMenuTrigger asChild>
      <Button size="sm">{side}</Button>
    </DropdownMenuTrigger>
    <DropdownMenuContent>
      <DropdownMenuLabel>Sort by</DropdownMenuLabel>
      <DropdownMenuCheckboxItem checked>Newest</DropdownMenuCheckboxItem>
      <DropdownMenuItem>{LONG_TEXT}</DropdownMenuItem>
      <DropdownMenuItem>{LONG_WORD}</DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem variant="destructive">Delete</DropdownMenuItem>
    </DropdownMenuContent>
  </DropdownMenu>
);

export const MenuLeft = meta.story({
  render: () => corners((side) => menu(side, "left")),
});

export const MenuRight = meta.story({
  render: () => corners((side) => menu(side, "right")),
});

export const Submenu = meta.story({
  render: () => (
    <DropdownMenu open modal={false}>
      <DropdownMenuTrigger asChild>
        <Button size="sm">Move</Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuSub open>
          <DropdownMenuSubTrigger>Move to a project</DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            <DropdownMenuItem>Garden</DropdownMenuItem>
            <DropdownMenuItem>{LONG_TEXT}</DropdownMenuItem>
          </DropdownMenuSubContent>
        </DropdownMenuSub>
      </DropdownMenuContent>
    </DropdownMenu>
  ),
  play: async () => {
    await screen.findByText("Garden");
  },
});

export const RightClickAtTheEdge = meta.story({
  render: () => (
    <ContextMenu>
      <ContextMenuTrigger className="block h-40 w-full bg-white/[0.06]">
        Right-click here
      </ContextMenuTrigger>
      <ContextMenuContent>
        <ContextMenuItem>Rename</ContextMenuItem>
        <ContextMenuItem>{LONG_TEXT}</ContextMenuItem>
        <ContextMenuItem>{LONG_WORD}</ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  ),
  play: async ({ canvas }) => {
    const target = canvas.getByText("Right-click here");
    const { right, top } = target.getBoundingClientRect();
    fireEvent.contextMenu(target, { clientX: right - 2, clientY: top + 20 });
    await screen.findByText("Rename");
  },
});

const popover = (side: string, open: string) => (
  <Popover key={side} open={side === open}>
    <PopoverTrigger asChild>
      <Button size="sm">{side}</Button>
    </PopoverTrigger>
    <PopoverContent aria-label="Details">
      <p>{LONG_TEXT}</p>
      <p>{LONG_WORD}</p>
    </PopoverContent>
  </Popover>
);

export const PopoverLeft = meta.story({
  render: () => corners((side) => popover(side, "left")),
});

export const PopoverRight = meta.story({
  render: () => corners((side) => popover(side, "right")),
});

export const Tooltips = meta.story({
  render: () =>
    corners((side) => (
      <Tooltip key={side} open>
        <TooltipTrigger asChild>
          <Button size="sm">{side}</Button>
        </TooltipTrigger>
        <TooltipContent>{side === "left" ? LONG_TEXT : "Short"}</TooltipContent>
      </Tooltip>
    )),
});

export const TooltipWithLongWord = meta.story({
  render: () => (
    <Tooltip open>
      <TooltipTrigger asChild>
        <Button size="sm">Path</Button>
      </TooltipTrigger>
      <TooltipContent>{LONG_WORD}</TooltipContent>
    </Tooltip>
  ),
});

export const HoverCards = meta.story({
  render: () => (
    <HoverCard open>
      <HoverCardTrigger asChild>
        <Button size="sm">Preview</Button>
      </HoverCardTrigger>
      <HoverCardContent>
        <p>{LONG_TEXT}</p>
        <p>{LONG_WORD}</p>
      </HoverCardContent>
    </HoverCard>
  ),
});
