import { FIELD_STYLE } from "@bessel/ui/lib/control-style";
import { cn } from "@bessel/ui/lib/utils";
import type * as React from "react";

function Input({ className, type, ...props }: React.ComponentProps<"input">) {
  return (
    <input
      type={type}
      data-slot="input"
      className={cn(
        FIELD_STYLE,
        "h-8 w-full min-w-0 rounded-lg px-3 py-1 text-13 selection:bg-primary selection:text-primary-foreground file:inline-flex file:h-7 file:border-0 file:bg-transparent file:text-12 file:font-medium file:text-white/85 disabled:pointer-events-none",
        type === "date" && "dark:[color-scheme:dark]",
        className,
      )}
      {...props}
    />
  );
}

export { Input };
