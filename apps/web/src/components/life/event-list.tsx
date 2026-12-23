import type { EventBrief } from "@bessel/client";
import { format } from "date-fns";
import { Pencil, Trash2 } from "lucide-react";
import { IconButton, Panel, SectionLabel } from "@/components/ui-kit";
import { fromApiDate, useLocalDay } from "@/lib/local-day";
import { cn } from "@/lib/utils";
import { CategoryIcon } from "./category-icon";
import { byMonth, eventDays } from "./life-events";

const SENSITIVITY: Record<EventBrief["sensitivity"], string | null> = {
  normal: null,
  health: "Health",
  money: "Money",
  relationships: "Relationships",
  private: "Private",
};

function EventRow({
  event,
  withYear,
  onEdit,
  onForget,
}: {
  event: EventBrief;
  withYear?: boolean;
  onEdit?: (event: EventBrief) => void;
  onForget?: (event: EventBrief) => void;
}) {
  const diary = event.kind === "day";
  return (
    <div className="group flex items-center gap-x-4 gap-y-1 px-4 py-3 @max-lg:flex-wrap">
      <span className="w-32 shrink-0 text-12 text-white/50 tabular-nums @max-lg:w-full">
        {eventDays(event, withYear)}
      </span>
      <CategoryIcon category={event.category} />
      <div className="min-w-0 flex-1">
        <p
          className={cn(
            "break-words text-13",
            diary ? "text-white/60" : "text-white/85",
            event.importance >= 4 && "font-medium",
          )}
        >
          {event.title}
        </p>
        {event.detail && (
          <p className="mt-0.5 whitespace-pre-line break-words text-12 text-white/50">
            {event.detail}
          </p>
        )}
        {event.outcome ? (
          <p className="mt-1 whitespace-pre-line text-12 text-white/70">
            How it turned out: {event.outcome}
          </p>
        ) : (
          event.review_on && (
            <p className="mt-1 text-12 text-white/50">
              Look back {format(fromApiDate(event.review_on), "d MMM yyyy")}
            </p>
          )
        )}
        {(event.people.length > 0 || event.sensitivity !== "normal") && (
          <p className="mt-1 text-11 text-white/50">
            {[event.people.join(", "), SENSITIVITY[event.sensitivity]]
              .filter(Boolean)
              .join(" - ")}
          </p>
        )}
      </div>
      {(onEdit || onForget) && (
        <div className="flex shrink-0 items-center gap-1 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100">
          {onEdit && (
            <IconButton
              title="Edit"
              aria-label={`Edit ${event.title}`}
              onClick={() => onEdit(event)}
            >
              <Pencil />
            </IconButton>
          )}
          {onForget && (
            <IconButton
              destructive
              title="Forget"
              aria-label={`Forget ${event.title}`}
              onClick={() => onForget(event)}
            >
              <Trash2 />
            </IconButton>
          )}
        </div>
      )}
    </div>
  );
}

export function EventList({
  events,
  onEdit,
  onForget,
}: {
  events: EventBrief[];
  onEdit?: (event: EventBrief) => void;
  onForget?: (event: EventBrief) => void;
}) {
  const today = useLocalDay();
  return (
    <div className="space-y-6">
      {byMonth(events, today).map(({ label, events: items }) => (
        <section key={label} aria-label={label}>
          <SectionLabel>{label}</SectionLabel>
          <Panel>
            {items.map((event) => (
              <EventRow
                key={event.id}
                event={event}
                onEdit={onEdit}
                onForget={onForget}
              />
            ))}
          </Panel>
        </section>
      ))}
    </div>
  );
}

/** Someone's life from the start, one row an event with its year. */
export function TheirLife({
  events,
  onEdit,
  onForget,
}: {
  events: EventBrief[];
  onEdit: (event: EventBrief) => void;
  onForget: (event: EventBrief) => void;
}) {
  return (
    <Panel>
      {events.map((event) => (
        <EventRow
          key={event.id}
          event={event}
          withYear
          onEdit={onEdit}
          onForget={onForget}
        />
      ))}
    </Panel>
  );
}
