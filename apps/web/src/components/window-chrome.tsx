import type { ComponentType, HTMLAttributes, ReactNode } from "react";
import { cn } from "@/lib/utils";

export const WINDOW_FRAME =
  "relative flex h-full flex-col overflow-hidden rounded-xl border border-white/10 bg-surface";

export function WindowTitleBar({
  icon: Icon,
  title,
  subtitle,
  leading,
  children,
  className,
  ...props
}: Omit<HTMLAttributes<HTMLDivElement>, "title"> & {
  icon: ComponentType<{ className?: string }>;
  title: ReactNode;
  /** Where it is, such as the code folder. */
  subtitle?: ReactNode;
  /** Rendered before the icon, e.g. a status dot. */
  leading?: ReactNode;
  /** Right-aligned actions. */
  children?: ReactNode;
}) {
  return (
    <div
      className={cn(
        "flex h-8 shrink-0 items-center gap-2 border-b border-white/[0.06] pr-1 pl-3",
        className,
      )}
      {...props}
    >
      {leading}
      <Icon className="size-3.5 shrink-0 text-white/50" />
      <span className="min-w-0 select-none truncate text-12 font-medium text-white/85">
        {title}
      </span>
      {subtitle && (
        <span className="min-w-0 shrink-[4] select-none truncate text-12 text-white/40">
          {subtitle}
        </span>
      )}
      {children && (
        <div className="ml-auto flex shrink-0 items-center gap-0.5">
          {children}
        </div>
      )}
    </div>
  );
}
