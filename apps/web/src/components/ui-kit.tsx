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
import { ChevronLeft, ChevronRight, Search } from "lucide-react";
import type {
  ButtonHTMLAttributes,
  ComponentProps,
  CSSProperties,
  HTMLAttributes,
  ReactNode,
} from "react";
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
        "divide-y divide-white/[0.06] overflow-hidden rounded-xl border border-white/[0.07] bg-white/[0.03]",
        className,
      )}
      style={style}
    >
      {children}
    </div>
  );
}

export function PanelRow({
  label,
  description,
  children,
  className,
}: {
  label: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex items-center justify-between gap-4 px-4 py-3.5",
        className,
      )}
    >
      <div className="min-w-0">
        <p className="truncate text-13 text-white/80">{label}</p>
        {description && (
          <p className="mt-0.5 truncate type-caption text-white/45">
            {description}
          </p>
        )}
      </div>
      {children && (
        <div className="flex shrink-0 items-center gap-2">{children}</div>
      )}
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
        "mb-2.5 flex items-center justify-between gap-2",
        className,
      )}
    >
      <p className="type-section text-white/50">{children}</p>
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
  /** One plain sentence; reserves its line while loading. */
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
        <h2 className="type-title text-white/90">{title}</h2>
        <p className="mt-0.5 text-13 text-white/50">{summary || "\u00a0"}</p>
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

/** Compact header row at the top of a page body: context on the left, controls on the right. */
export function PageToolbar({
  description,
  children,
  className,
}: {
  description?: ReactNode;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex flex-wrap items-center justify-between gap-x-4 gap-y-2",
        className,
      )}
    >
      {description ? (
        <p className="min-w-0 text-12 text-white/50">{description}</p>
      ) : (
        <span />
      )}
      {children && (
        <div className="flex flex-wrap items-center gap-2">{children}</div>
      )}
    </div>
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
        className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-white/35"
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
        "flex shrink-0 items-center justify-center rounded-md text-white/40 outline-none transition-colors duration-150 focus-visible:ring-1 focus-visible:ring-white/25 disabled:pointer-events-none disabled:opacity-30 [&_svg]:size-3.5",
        destructive
          ? "hover:bg-danger/10 hover:text-danger"
          : "hover:bg-white/[0.06] hover:text-white/85",
        className,
      )}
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
  size = "sm",
  className,
  ...props
}: LabelledButtonProps & { destructive?: boolean }) {
  return (
    <button
      type="button"
      className={cn(
        LABELLED_BUTTON,
        CONTROL_HEIGHT[size],
        "px-2.5",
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
  info: ["border-white/[0.07] bg-white/[0.03]", "text-white/45"],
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
        "flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2 text-12 text-white/65",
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
          {title && <p className="text-13 text-white/85">{title}</p>}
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
        <div className="mb-1 flex size-8 items-center justify-center rounded-lg bg-white/[0.05] text-white/40 [&_svg]:size-4">
          {icon}
        </div>
      )}
      {title && <p className="text-13 font-medium text-white/70">{title}</p>}
      {children && <div className="text-12 text-white/40">{children}</div>}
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
      <span className="min-w-28 px-1 text-center text-12 font-medium tabular-nums text-white/80">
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

export function StatTile({
  label,
  value,
  hint,
  className,
}: {
  label: ReactNode;
  value: ReactNode;
  hint?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "@container min-w-0 rounded-xl border border-white/[0.07] bg-white/[0.03] px-3.5 py-3",
        className,
      )}
    >
      <p className="truncate type-caption text-white/50">{label}</p>
      {/* A number is never cut off: narrow tiles step the size down instead. */}
      <p className="mt-1 type-metric whitespace-nowrap text-white/90 @max-[11rem]:text-15">
        {value}
      </p>
      {hint && (
        <p className="mt-0.5 line-clamp-2 type-caption text-white/40">{hint}</p>
      )}
    </div>
  );
}

/** One labelled horizontal bar in a ranked list (activity by app, sleep by night…). */
export function BarRow({
  label,
  fraction,
  value,
  detail,
  color,
}: {
  label: ReactNode;
  /** 0–1, relative to the longest bar in the list. */
  fraction: number;
  value: ReactNode;
  detail?: ReactNode;
  /** Any CSS color; defaults to the accent. */
  color?: string;
}) {
  return (
    <div className="flex min-w-0 items-center gap-3">
      <span className="w-1/3 max-w-44 shrink-0 truncate text-12 text-white/70">
        {label}
      </span>
      <div className="relative h-1.5 min-w-8 flex-1 overflow-hidden rounded-full bg-white/[0.06]">
        <div
          className={cn(
            "absolute inset-y-0 left-0",
            !color && "bg-primary-500",
          )}
          style={{
            width: `${Math.max(0, Math.min(1, fraction)) * 100}%`,
            background: color,
          }}
        />
      </div>
      <span className="w-14 shrink-0 text-right text-12 tabular-nums text-white/70">
        {value}
      </span>
      {detail !== undefined && (
        <span className="w-10 shrink-0 text-right text-11 tabular-nums text-white/40">
          {detail}
        </span>
      )}
    </div>
  );
}
