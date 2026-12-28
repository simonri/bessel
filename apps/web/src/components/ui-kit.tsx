import { Label } from "@bessel/ui/components/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@bessel/ui/components/select";
import {
  CONTROL_HEIGHT,
  CONTROL_SQUARE,
  type ControlSize,
} from "@bessel/ui/lib/control-size";
import { BUTTON_STYLE, FIELD_STYLE } from "@bessel/ui/lib/control-style";
import { ChevronLeft, ChevronRight, Search, X } from "lucide-react";
import type {
  ButtonHTMLAttributes,
  ComponentProps,
  CSSProperties,
  HTMLAttributes,
  ReactNode,
} from "react";
import { useId, useState } from "react";
import { pastel } from "@/lib/pastel";
import { cn } from "@/lib/utils";

// App-wide building blocks for settings and page content. Everything here is
// tuned for the dark chrome (white-alpha text/borders on glass or panel
// surfaces) and stays legible when a page is squeezed into a canvas widget.

export function Panel({
  children,
  className,
  style,
}: {
  children: ReactNode;
  className?: string;
  style?: CSSProperties;
}) {
  return (
    <div
      className={cn(
        "divide-y divide-white/[0.07] overflow-hidden rounded-xl border border-white/[0.07] bg-white/[0.03]",
        className,
      )}
      style={style}
    >
      {children}
    </div>
  );
}

/** A row in a Panel, lined up with the text in a Card. A button when it opens something. */
export function PanelRow({
  onClick,
  className,
  children,
}: {
  onClick?: () => void;
  className?: string;
  children: ReactNode;
}) {
  const layout = cn(
    "flex w-full items-center gap-3 px-4 py-3 text-left",
    className,
  );
  if (!onClick) return <div className={layout}>{children}</div>;
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        layout,
        "transition-colors duration-150 hover:bg-white/[0.03] focus-visible:bg-white/[0.06] focus-visible:outline-none",
      )}
    >
      {children}
    </button>
  );
}

/**
 * One thing on a page, in a box. It owns its padding, so text starts at the
 * same place in every card: never pass a padding of your own.
 */
export function Card({
  label,
  title,
  action,
  className,
  children,
}: {
  /** What a screen reader calls it, when the title isn't plain text. */
  label?: string;
  title?: ReactNode;
  /** Right of the title, without making its line any taller. */
  action?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section
      aria-label={label ?? (typeof title === "string" ? title : undefined)}
      className={cn(
        "rounded-xl border border-white/[0.07] bg-white/[0.03] p-4",
        className,
      )}
    >
      {(title || action) && (
        <div
          data-action={action ? "" : undefined}
          className="mb-3 flex min-h-4 items-center justify-between gap-3"
        >
          <h3 className="flex min-w-0 items-center gap-2 type-label text-soft">
            {title}
          </h3>
          {action && (
            <div className="-my-1.5 flex shrink-0 items-center gap-2">
              {action}
            </div>
          )}
        </div>
      )}
      {children}
    </section>
  );
}

/**
 * Rows in a `Card` that light up. Their text lines up with the card's title,
 * and the lit row is as far from the card's bottom as from its sides. Under a
 * button it keeps clear of it.
 */
export function CardList({
  as: List = "ul",
  children,
}: {
  as?: "ul" | "ol" | "div";
  children: ReactNode;
}) {
  return (
    <List className="-mx-2 -mt-1 flex flex-col first:-mt-2 last:-mb-2 [[data-action]+&]:mt-0">
      {children}
    </List>
  );
}

/** One of a few views or ranges, all in sight. */
export function Segmented<T extends string>({
  label,
  value,
  onChange,
  options,
  size = "sm",
  className,
}: {
  label: string;
  value: T;
  onChange: (value: T) => void;
  options: readonly {
    value: T;
    label: ReactNode;
    title?: string;
    /** Its own tint when picked, where the hue is the information. */
    tint?: CSSProperties;
  }[];
  size?: "xs" | "sm" | "default";
  className?: string;
}) {
  return (
    <fieldset
      aria-label={label}
      className={cn(
        "flex w-fit min-w-0 shrink-0 rounded-lg bg-white/[0.06] p-0.5",
        CONTROL_HEIGHT[size],
        className,
      )}
    >
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          title={option.title}
          aria-pressed={value === option.value}
          onClick={() => onChange(option.value)}
          style={value === option.value ? option.tint : undefined}
          className={cn(
            "flex h-full items-center gap-1.5 rounded-md px-2.5 text-12 font-medium whitespace-nowrap transition-colors duration-150 [&_svg]:size-3.5",
            value === option.value
              ? "bg-white/10 text-strong"
              : "text-muted hover:text-normal",
          )}
        >
          {option.label}
        </button>
      ))}
    </fieldset>
  );
}

/** How much of a whole, from 0 to 1. The number itself is written beside it. */
export function Meter({
  fraction,
  tone = "primary",
  color,
  className,
}: {
  fraction: number;
  tone?: "primary" | "danger";
  /** Only when the hue says which one it is, such as a category. */
  color?: string;
  className?: string;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        "block h-1.5 overflow-hidden rounded-full bg-white/[0.06]",
        className,
      )}
    >
      <span
        className={cn(
          "block h-full rounded-full",
          !color && (tone === "danger" ? "bg-danger/70" : "bg-primary-500"),
        )}
        style={{
          width: `${Math.max(0, Math.min(1, fraction)) * 100}%`,
          backgroundColor: color,
        }}
      />
    </span>
  );
}

/** The exact values where the pointer is in a chart. */
export function ChartTooltip({
  title,
  children,
}: {
  title: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="rounded-lg border border-white/10 bg-popover px-3 py-2 text-12 shadow-lg">
      <p className="font-medium text-strong">{title}</p>
      {children}
    </div>
  );
}

const BADGE_TONE = {
  neutral: "border-white/10 bg-white/[0.06] text-soft",
  success: "border-success/25 bg-success/10 text-success",
  warning: "border-warning/25 bg-warning/10 text-warning",
  danger: "border-danger/25 bg-danger/10 text-danger",
} as const;

/** A word or two about the thing beside it. Something to read, so it's square; a Chip is round. */
export function Badge({
  tone = "neutral",
  className,
  ...props
}: ComponentProps<"span"> & { tone?: keyof typeof BADGE_TONE }) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-md border px-1.5 type-badge [&_svg]:size-3",
        BADGE_TONE[tone],
        className,
      )}
      {...props}
    />
  );
}

/** A small choice to press: a filter, a quick pick. Leave `pressed` out when it only opens something. */
export function Chip({
  pressed,
  className,
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { pressed?: boolean }) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      className={cn(
        "inline-flex h-6 max-w-full shrink-0 items-center gap-1 rounded-full px-2.5 text-11 font-medium ring-1 outline-none transition-colors duration-150 focus-visible:ring-white/40 [&_svg]:size-3 [&_svg]:shrink-0",
        pressed
          ? "bg-white/10 text-strong ring-white/15"
          : "text-muted ring-white/[0.07] hover:bg-white/[0.06] hover:text-normal",
        className,
      )}
      {...props}
    >
      {children}
    </button>
  );
}

/** Something added to a list, with a way to take it off again. */
export function RemovableChip({
  children,
  removeLabel,
  onRemove,
}: {
  children: ReactNode;
  removeLabel: string;
  onRemove: () => void;
}) {
  return (
    <span className="inline-flex h-6 max-w-full items-center gap-1 rounded-full bg-white/[0.06] pr-1 pl-2.5 text-12 text-normal ring-1 ring-white/[0.07]">
      <span className="truncate">{children}</span>
      <button
        type="button"
        aria-label={removeLabel}
        title={removeLabel}
        onClick={onRemove}
        className="flex size-4 shrink-0 items-center justify-center rounded-full text-faint outline-none hover:bg-white/10 hover:text-normal focus-visible:ring-1 focus-visible:ring-white/25"
      >
        <X className="size-3" />
      </button>
    </span>
  );
}

/**
 * The round icon, initial or number that starts a row. `logo` takes its place
 * as long as it loads. Small for steps and timelines, where it only marks a spot.
 */
export function Disc({
  small,
  hue,
  logo,
  className,
  style,
  children,
  ...props
}: ComponentProps<"span"> & {
  small?: boolean;
  /** Tints it in this hue. */
  hue?: number;
  logo?: string | null;
}) {
  const [broken, setBroken] = useState<string | null>(null);
  const showsLogo = !!logo && logo !== broken;
  return (
    <span
      className={cn(
        "flex shrink-0 items-center justify-center overflow-hidden rounded-full font-medium [&_svg]:size-3.5",
        small ? "size-6 text-11" : "size-8 text-12",
        className,
        showsLogo && "bg-white",
      )}
      style={
        hue === undefined || showsLogo
          ? style
          : { backgroundColor: pastel(hue, 0.16), color: pastel(hue), ...style }
      }
      {...props}
    >
      {showsLogo ? (
        <img
          src={logo}
          alt=""
          loading="lazy"
          className="size-full object-cover"
          onError={() => setBroken(logo)}
        />
      ) : (
        children
      )}
    </span>
  );
}

/** Points right, and down once what it belongs to is open. Leave `open` out inside a CollapsibleTrigger with `group`. */
export function FoldArrow({
  open,
  className,
}: {
  open?: boolean;
  className?: string;
}) {
  return (
    <ChevronRight
      aria-hidden
      className={cn(
        "size-3.5 shrink-0 text-faint transition-transform duration-150",
        open === undefined
          ? "group-data-[state=open]:rotate-90"
          : open && "rotate-90",
        className,
      )}
    />
  );
}

/**
 * A form control under its name. Take the id from `children` when there's one
 * control to point at; plain children are for what names itself, like a picker.
 */
export function Field({
  label,
  className,
  children,
}: {
  label: ReactNode;
  className?: string;
  children: ReactNode | ((id: string) => ReactNode);
}) {
  const id = useId();
  const pointsAtOne = typeof children === "function";
  return (
    <div className={cn("flex min-w-0 flex-col gap-2", className)}>
      <Label htmlFor={pointsAtOne ? id : undefined} asChild={!pointsAtOne}>
        {pointsAtOne ? label : <span>{label}</span>}
      </Label>
      {pointsAtOne ? children(id) : children}
    </div>
  );
}

export function SectionLabel({
  children,
  action,
  className,
}: {
  children: ReactNode;
  /** Right-aligned, e.g. a count or a small link button. */
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "mb-2 flex flex-wrap items-center justify-between gap-2",
        className,
      )}
    >
      <p className="type-section text-muted">{children}</p>
      {action}
    </div>
  );
}

/**
 * The top of every page: what it shows, one sentence on what's in it right
 * now, and the page's controls (date stepper, filters) always on the right.
 */
export function PageHeader({
  title,
  summary,
  children,
  className,
}: {
  title: ReactNode;
  /** One sentence that says something the page doesn't; null reserves its line while loading. */
  summary?: ReactNode;
  /** Controls, right-aligned. */
  children?: ReactNode;
  className?: string;
}) {
  return (
    <header
      className={cn(
        "flex flex-wrap items-start justify-between gap-3",
        className,
      )}
    >
      <div className="min-w-0">
        <h2 className="type-title text-strong">{title}</h2>
        {summary !== undefined && (
          <p className="mt-0.5 text-13 text-muted">{summary || "\u00a0"}</p>
        )}
      </div>
      {/* Controls up to 32px tall, centred on the title's 28px line. */}
      {children && (
        <div className="-my-0.5 flex min-h-8 flex-wrap items-center gap-2">
          {children}
        </div>
      )}
    </header>
  );
}

type TextInputProps = Omit<ComponentProps<"input">, "size"> & {
  size?: "sm" | "default";
};

export function TextInput({
  size = "default",
  className,
  ...props
}: TextInputProps) {
  return (
    <input
      type="text"
      className={cn(
        FIELD_STYLE,
        CONTROL_HEIGHT[size],
        size === "sm" ? "rounded-md px-2.5 text-12" : "rounded-lg px-3 text-13",
        "w-full min-w-0 [color-scheme:dark]",
        className,
      )}
      {...props}
    />
  );
}

/** Finds something in what's on screen. `className` places the whole field. */
export function SearchInput({
  className,
  ...props
}: Omit<TextInputProps, "type">) {
  return (
    <div className={cn("relative min-w-0", className)}>
      <Search
        aria-hidden
        className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-faint"
      />
      <TextInput type="search" className="pr-2.5 pl-8" {...props} />
    </div>
  );
}

/** A pick from a short, fixed list. */
export function OptionSelect<T extends string>({
  value,
  onChange,
  options,
  size = "default",
  className,
  ...props
}: {
  value: T;
  onChange: (value: T) => void;
  options: readonly { value: T; label: string }[];
  size?: "sm" | "default";
  className?: string;
  disabled?: boolean;
  id?: string;
  "aria-label"?: string;
}) {
  const { disabled, ...trigger } = props;
  return (
    <Select
      value={value}
      onValueChange={(next) => onChange(next as T)}
      disabled={disabled}
    >
      <SelectTrigger size={size} className={className} {...trigger}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent position="popper" align="start">
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

const ICON_BUTTON =
  "flex shrink-0 items-center justify-center rounded-md text-faint outline-none transition-colors duration-150 focus-visible:ring-1 focus-visible:ring-white/25 disabled:pointer-events-none disabled:opacity-40 aria-pressed:bg-white/10 aria-pressed:text-strong [&_svg]:size-3.5";
const ICON_BUTTON_HOVER = "hover:bg-white/[0.06] hover:text-strong";

export function IconLink({ className, ...props }: ComponentProps<"a">) {
  return (
    <a
      className={cn(
        CONTROL_SQUARE.sm,
        ICON_BUTTON,
        ICON_BUTTON_HOVER,
        className,
      )}
      {...props}
    />
  );
}

export function IconButton({
  destructive,
  size = "sm",
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  destructive?: boolean;
  size?: Exclude<ControlSize, "lg">;
}) {
  return (
    <button
      type="button"
      className={cn(
        CONTROL_SQUARE[size],
        ICON_BUTTON,
        destructive
          ? "hover:bg-danger/10 hover:text-danger"
          : ICON_BUTTON_HOVER,
        className,
      )}
      title={props["aria-label"]}
      {...props}
    />
  );
}

type LabelledButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  size?: "sm" | "default";
};

const LABELLED_BUTTON =
  "inline-flex shrink-0 items-center justify-center gap-1.5 rounded-md text-12 font-medium outline-none transition-colors duration-150 focus-visible:ring-1 focus-visible:ring-white/25 disabled:pointer-events-none disabled:opacity-40 [&_svg]:size-3.5";

export function SoftButton({
  destructive,
  wraps,
  size = "sm",
  className,
  ...props
}: LabelledButtonProps & {
  destructive?: boolean;
  /** For text someone else wrote: the button grows taller instead of too wide. */
  wraps?: boolean;
}) {
  return (
    <button
      type="button"
      className={cn(
        LABELLED_BUTTON,
        CONTROL_HEIGHT[size],
        "px-2.5",
        wraps &&
          "h-auto min-h-8 max-w-full shrink py-1.5 text-left wrap-anywhere",
        destructive ? BUTTON_STYLE.danger : BUTTON_STYLE.soft,
        className,
      )}
      {...props}
    />
  );
}

/** Cancel and other ways out, beside a SoftButton or PrimaryButton. */
export function QuietButton({
  size = "sm",
  className,
  ...props
}: LabelledButtonProps) {
  return (
    <button
      type="button"
      className={cn(
        LABELLED_BUTTON,
        CONTROL_HEIGHT[size],
        "px-2.5",
        BUTTON_STYLE.quiet,
        className,
      )}
      {...props}
    />
  );
}

/** Shows more of what is here, or takes a small step beside the text: words alone, never a background. */
export function LinkButton({
  size = "sm",
  className,
  ...props
}: LabelledButtonProps) {
  return (
    <button
      type="button"
      className={cn(
        LABELLED_BUTTON,
        CONTROL_HEIGHT[size],
        "text-soft underline-offset-4 hover:text-strong hover:underline",
        className,
      )}
      {...props}
    />
  );
}

/** The one thing to do here. `square` for an icon alone. */
export function PrimaryButton({
  size = "default",
  square,
  className,
  ...props
}: LabelledButtonProps & { square?: boolean }) {
  return (
    <button
      type="button"
      className={cn(
        LABELLED_BUTTON,
        square
          ? CONTROL_SQUARE[size]
          : [CONTROL_HEIGHT[size], size === "sm" ? "px-3" : "px-4"],
        BUTTON_STYLE.primary,
        className,
      )}
      {...props}
    />
  );
}

const NOTICE_TONE = {
  info: ["border-white/[0.07] bg-white/[0.03]", "text-muted"],
  accent: ["border-primary-500/20 bg-primary-500/[0.07]", "text-primary-300"],
  warning: ["border-warning/20 bg-warning/[0.07]", "text-warning"],
  danger: ["border-danger/20 bg-danger/[0.08]", "text-danger"],
} as const;

/**
 * Something to know, right where it matters. Only the icon and surface carry
 * the tone; the words stay as readable as the rest.
 */
export function Notice({
  tone = "info",
  icon,
  title,
  actions,
  flush,
  className,
  children,
  ...props
}: Omit<HTMLAttributes<HTMLDivElement>, "title"> & {
  tone?: keyof typeof NOTICE_TONE;
  icon?: ReactNode;
  title?: ReactNode;
  /** Buttons, on the right while there's room. */
  actions?: ReactNode;
  /** A bar across the top of a widget, edge to edge. */
  flush?: boolean;
}) {
  const [surface, accent] = NOTICE_TONE[tone];
  return (
    <div
      className={cn(
        "flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2 text-12 text-soft",
        surface,
        flush ? "shrink-0 border-b" : "rounded-lg border",
        className,
      )}
      {...props}
    >
      <div
        className={cn(
          "flex min-w-40 flex-1 gap-2",
          title ? "items-start" : "items-center",
        )}
      >
        {icon && (
          <span
            aria-hidden
            className={cn(
              "flex h-4 shrink-0 items-center [&_svg]:size-3.5",
              title && "h-5",
              accent,
            )}
          >
            {icon}
          </span>
        )}
        <div className="min-w-0 flex-1">
          {title && <p className="text-13 text-strong">{title}</p>}
          {children}
        </div>
      </div>
      {actions && (
        <div className="flex shrink-0 items-center gap-1.5">{actions}</div>
      )}
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  children,
  className,
}: {
  icon?: ReactNode;
  title?: ReactNode;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-white/10 px-4 py-8 text-center",
        className,
      )}
    >
      {icon && (
        <div className="mb-1 flex size-8 items-center justify-center rounded-lg bg-white/[0.06] text-faint [&_svg]:size-4">
          {icon}
        </div>
      )}
      {title && <p className="text-13 font-medium text-normal">{title}</p>}
      {children && <div className="text-12 text-muted">{children}</div>}
    </div>
  );
}

/** Stable keys for a row of loading placeholders, which have no identity of their own. */
export function placeholderKeys(count: number): string[] {
  return Array.from({ length: count }, (_, i) => `placeholder-${i}`);
}

/** Previous / label / next stepper for date ranges. */
export function PeriodNav({
  label,
  onPrev,
  onNext,
  prevDisabled,
  nextDisabled,
  className,
}: {
  label: ReactNode;
  onPrev: () => void;
  onNext: () => void;
  prevDisabled?: boolean;
  nextDisabled?: boolean;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex h-8 items-center rounded-lg border border-white/10 bg-white/[0.03]",
        className,
      )}
    >
      <IconButton
        onClick={onPrev}
        disabled={prevDisabled}
        title="Previous"
        className="h-full rounded-r-none"
      >
        <ChevronLeft />
      </IconButton>
      <span className="min-w-28 px-1 text-center text-12 font-medium tabular-nums text-normal">
        {label}
      </span>
      <IconButton
        onClick={onNext}
        disabled={nextDisabled}
        title="Next"
        className="h-full rounded-l-none"
      >
        <ChevronRight />
      </IconButton>
    </div>
  );
}
