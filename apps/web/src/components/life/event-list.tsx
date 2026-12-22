import type { EventBrief } from "@bessel/client";
import { Pencil, Trash2 } from "lucide-react";
import { IconButton, Panel, SectionLabel } from "@/components/ui-kit";
import { useLocalDay } from "@/lib/local-day";
import { cn } from "@/lib/utils";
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
  onEdit,
  onForget,
}: {
  event: EventBrief;
  onEdit?: (event: EventBrief) => void;
  onForget?: (event: EventBrief) => void;
}) {
  const diary = event.kind === "day";
  return (
    <div className="group flex items-center gap-4 px-4 py-3">
      <span className="w-28 shrink-0 text-12 text-white/45 tabular-nums">
        {eventDays(event)}
      </span>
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
        {(event.people.length > 0 || event.sensitivity !== "normal") && (
          <p className="mt-1 text-11 text-white/40">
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
    <div className="space-y-5">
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
