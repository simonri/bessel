import { BUTTON_STYLE } from "@bessel/ui/lib/control-style";
import { Star } from "lucide-react";
import { cn } from "@/lib/utils";

export type PlaceStatus = "want_to_go" | "visited";

const STATUSES: { value: PlaceStatus; label: string }[] = [
  { value: "want_to_go", label: "Want to go" },
  { value: "visited", label: "Visited" },
];

export function PlaceStatusPicker({
  value,
  onChange,
}: {
  value: string;
  onChange: (status: PlaceStatus) => void;
}) {
  return (
    <fieldset aria-label="Status" className="flex gap-2">
      {STATUSES.map((status) => (
        <button
          key={status.value}
          type="button"
          aria-pressed={value === status.value}
          onClick={() => onChange(status.value)}
          className={cn(
            "h-8 flex-1 rounded-md border border-transparent text-12 font-medium outline-none transition-colors duration-150 focus-visible:ring-1 focus-visible:ring-white/25",
            value === status.value ? BUTTON_STYLE.primary : BUTTON_STYLE.soft,
          )}
        >
          {status.label}
        </button>
      ))}
    </fieldset>
  );
}

/** Picking the current rating again clears it. */
export function RatingPicker({
  value,
  onChange,
}: {
  value: number | null;
  onChange: (rating: number | null) => void;
}) {
  return (
    <fieldset aria-label="Rating" className="flex">
      {[1, 2, 3, 4, 5].map((star) => (
        <button
          key={star}
          type="button"
          aria-label={`${star} of 5`}
          aria-pressed={value === star}
          onClick={() => onChange(value === star ? null : star)}
          className={cn(
            "flex size-7 items-center justify-center rounded-md outline-none transition-colors duration-150 focus-visible:ring-1 focus-visible:ring-white/25",
            value && star <= value
              ? "text-warning"
              : "text-white/20 hover:text-warning/50",
          )}
        >
          <Star className="size-4 fill-current" />
        </button>
      ))}
    </fieldset>
  );
}
