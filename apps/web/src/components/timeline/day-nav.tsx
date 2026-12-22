import { ChevronLeft, ChevronRight } from "lucide-react";
import { IconButton, SoftButton } from "@/components/ui-kit";

/** Steps between days; the page's title says which one it is. */
export function DayNav({
  onPrev,
  onNext,
  prevDisabled,
  nextDisabled,
  onLatest,
  latestLabel = "Today",
}: {
  onPrev: () => void;
  onNext: () => void;
  prevDisabled?: boolean;
  nextDisabled: boolean;
  /** Absent when the latest day is the one shown. */
  onLatest?: () => void;
  latestLabel?: string;
}) {
  return (
    <div className="flex items-center gap-1">
      {onLatest && (
        <SoftButton onClick={onLatest} className="mr-1">
          {latestLabel}
        </SoftButton>
      )}
      <IconButton title="Previous day" onClick={onPrev} disabled={prevDisabled}>
        <ChevronLeft />
      </IconButton>
      <IconButton title="Next day" onClick={onNext} disabled={nextDisabled}>
        <ChevronRight />
      </IconButton>
    </div>
  );
}
