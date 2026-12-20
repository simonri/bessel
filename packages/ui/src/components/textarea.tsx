import { FIELD_STYLE } from "@bessel/ui/lib/control-style";
import { cn } from "@bessel/ui/lib/utils";
import type * as React from "react";

function Textarea({ className, ...props }: React.ComponentProps<"textarea">) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(
        FIELD_STYLE,
        "flex field-sizing-content min-h-16 w-full rounded-lg px-3 py-2 text-13",
        className,
      )}
      {...props}
    />
  );
}

export { Textarea };
