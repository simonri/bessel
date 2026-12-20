import { BUTTON_STYLE } from "@bessel/ui/lib/control-style";
import { cn } from "@bessel/ui/lib/utils";
import { cva, type VariantProps } from "class-variance-authority";
import { Slot } from "radix-ui";
import type * as React from "react";

const buttonVariants = cva(
  [
    "box-border relative inline-flex items-center gap-1.5 whitespace-nowrap rounded-md",
    "disabled:pointer-events-none disabled:opacity-50",
    "selection:text-current",
    "transition-[background-color,color] duration-150",
    "focus:outline-none",
    "motion-reduce:transition-none",
    "[&_svg]:pointer-events-none [&_svg]:shrink-0",
  ],
  {
    variants: {
      align: {
        center: "justify-center",
        start: "justify-start",
      },
      variant: {
        default: BUTTON_STYLE.primary,
        primary: BUTTON_STYLE.primary,
        secondary: BUTTON_STYLE.soft,
        outline:
          "ring-1 ring-inset ring-white/10 bg-white/[0.03] text-white/75 hover:bg-white/[0.06] hover:text-white/90",
        ghost:
          "bg-transparent text-white/55 hover:text-white/85 hover:bg-white/[0.06]",
        link: "bg-transparent text-white/55 hover:text-white/85",
        destructive: BUTTON_STYLE.danger,
        contrast: "bg-foreground text-background hover:bg-foreground/90",
      },
      size: {
        default:
          "h-8 px-4 font-medium text-12 [&_svg:not([class*='size-'])]:size-4",
        lg: "h-10 px-4 font-medium text-base [&_svg:not([class*='size-'])]:size-4",
        sm: "h-7 px-2.5 font-medium text-12 [&_svg:not([class*='size-'])]:size-3.5",
        xs: "h-6 px-2 font-medium text-xs [&_svg:not([class*='size-'])]:size-3",
        icon: "size-8 p-0 [&_svg:not([class*='size-'])]:size-4",
        iconSm: "size-5 p-0 [&_svg:not([class*='size-'])]:size-3.5",
        iconMd: "size-7 p-0 [&_svg:not([class*='size-'])]:size-4",
        // Backward compat
        "icon-xs": "size-6 p-0 [&_svg:not([class*='size-'])]:size-3",
        "icon-sm": "size-8 p-0 [&_svg:not([class*='size-'])]:size-4",
        "icon-lg": "size-10 p-0 [&_svg:not([class*='size-'])]:size-5",
      },
      shape: {
        default: "",
        pill: "rounded-full",
      },
    },
    compoundVariants: [
      {
        variant: "ghost",
        size: "icon",
        className: "text-muted-foreground hover:text-foreground",
      },
      {
        variant: "ghost",
        size: "iconSm",
        className: "text-muted-foreground hover:text-foreground",
      },
      {
        variant: "ghost",
        size: "iconMd",
        className: "text-muted-foreground hover:text-foreground",
      },
    ],
    defaultVariants: {
      align: "center",
      variant: "default",
      size: "default",
      shape: "default",
    },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

function Button({
  className,
  variant = "default",
  size = "default",
  align,
  shape = "default",
  asChild = false,
  disabled,
  ...props
}: ButtonProps) {
  const Comp = asChild ? Slot.Root : "button";

  return (
    <Comp
      data-slot="button"
      aria-disabled={disabled}
      disabled={disabled}
      className={cn(
        buttonVariants({
          align,
          variant,
          size,
          shape,
          className,
        }),
      )}
      {...props}
    />
  );
}

export { Button, buttonVariants };
