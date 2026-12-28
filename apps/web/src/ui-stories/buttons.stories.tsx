import { Button, type ButtonProps } from "@bessel/ui/components/button";
import { Toggle } from "@bessel/ui/components/toggle";
import {
  ToggleGroup,
  ToggleGroupItem,
} from "@bessel/ui/components/toggle-group";
import { Bold, Italic, Plus } from "lucide-react";
import preview from "#.storybook/preview";
import { LinkButton } from "@/components/ui-kit";

const meta = preview.meta({ title: "UI/Buttons" });

const VARIANTS = [
  "primary",
  "secondary",
  "ghost",
  "destructive",
] as const satisfies ButtonProps["variant"][];

export const Variants = meta.story({
  render: () => (
    <div className="flex flex-wrap items-center gap-2">
      {VARIANTS.map((variant) => (
        <Button key={variant} variant={variant}>
          {variant}
        </Button>
      ))}
    </div>
  ),
});

export const Disabled = meta.story({
  render: () => (
    <div className="flex flex-wrap items-center gap-2">
      {VARIANTS.map((variant) => (
        <Button key={variant} variant={variant} disabled>
          {variant}
        </Button>
      ))}
    </div>
  ),
});

export const Sizes = meta.story({
  render: () => (
    <div className="flex flex-wrap items-center gap-2">
      {(["lg", "default", "sm", "xs"] as const).map((size) => (
        <Button key={size} size={size}>
          <Plus />
          {size}
        </Button>
      ))}
      {(["icon", "iconMd", "iconSm"] as const).map((size) => (
        <Button key={size} size={size} variant="ghost" aria-label={size}>
          <Plus />
        </Button>
      ))}
    </div>
  ),
});

export const Toggles = meta.story({
  render: () => (
    <div className="flex flex-wrap items-center gap-4">
      <Toggle aria-label="Bold" defaultPressed>
        <Bold />
      </Toggle>
      <ToggleGroup type="multiple" variant="outline" defaultValue={["italic"]}>
        <ToggleGroupItem value="bold" aria-label="Bold">
          <Bold />
        </ToggleGroupItem>
        <ToggleGroupItem value="italic" aria-label="Italic">
          <Italic />
        </ToggleGroupItem>
      </ToggleGroup>
    </div>
  ),
});

export const Links = meta.story({
  render: () => (
    <div className="flex flex-wrap items-center gap-4">
      <LinkButton>Show the other 3</LinkButton>
      <LinkButton size="default">Show all 24</LinkButton>
      <LinkButton disabled>Undo</LinkButton>
    </div>
  ),
});
