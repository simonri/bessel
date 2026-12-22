import { type EventBrief, listMemoryEventsOptions } from "@bessel/client";
import { Spinner } from "@bessel/ui/components/spinner";
import { useQuery } from "@tanstack/react-query";
import { BookOpen } from "lucide-react";
import { EmptyState, Notice } from "@/components/ui-kit";
import { client } from "@/lib/client";
import { fromApiDate, useLocalDay } from "@/lib/local-day";
import { cn } from "@/lib/utils";
import { eventDays, storyYears } from "./life-events";

function Beat({ event }: { event: EventBrief }) {
  const chapter = event.kind === "chapter";
  const turning = event.importance >= 5;
  return (
    <li className="relative">
      <span
        aria-hidden
        className={cn(
          "absolute top-2 -left-8 size-2 -translate-x-1/2 rounded-full ring-4 ring-surface",
          turning ? "bg-primary-400" : chapter ? "bg-white/50" : "bg-white/20",
        )}
      />
      <p className="text-12 text-white/40">{eventDays(event)}</p>
      <h4
        className={cn(
          "text-white/90",
          turning
            ? "type-title"
            : chapter
              ? "text-15 font-semibold"
              : "text-13 font-medium",
        )}
      >
        {event.title}
      </h4>
      {event.detail && (
        <p
          className={cn(
            "mt-1 max-w-prose whitespace-pre-line leading-relaxed",
            chapter ? "text-13 text-white/70" : "text-13 text-white/50",
          )}
        >
          {event.detail}
        </p>
      )}
    </li>
  );
}

/** Life as a story: a year at a time, chapters told in full and turning points standing out. */
export function LifeStory() {
  const today = useLocalDay();
  const { data, isLoading, isError } = useQuery(
    listMemoryEventsOptions({ client, query: { diary: true, limit: 200 } }),
  );
  if (isLoading)
    return <Spinner className="mx-auto my-10 size-5 text-white/50" />;
  if (isError) return <Notice tone="danger">Couldn't load your story.</Notice>;
  const years = storyYears(data?.events ?? [], today);
  if (years.length === 0)
    return (
      <EmptyState icon={<BookOpen />} title="Your story starts here">
        Every week gets a chapter of its own, and the big moments join them.
      </EmptyState>
    );
  const first = years.at(-1)?.events.at(-1);
  return (
    <div className="flex flex-col gap-12 py-2">
      {years.map(({ year, events }) => (
        <section
          key={year}
          aria-label={String(year)}
          className="grid gap-x-10 gap-y-4 @2xl:grid-cols-[7rem_1fr]"
        >
          <h3 className="type-display text-white/25 tabular-nums @2xl:sticky @2xl:top-0 @2xl:self-start">
            {year}
          </h3>
          <ol className="ml-2 flex flex-col gap-7 border-l border-white/[0.08] pl-8">
            {events.map((event) => (
              <Beat key={event.id} event={event} />
            ))}
          </ol>
        </section>
      ))}
      {first && data && data.total <= data.events.length && (
        <p className="text-center text-12 text-white/35">
          And that's how it began, in{" "}
          {fromApiDate(first.happened_on).getFullYear()}.
        </p>
      )}
    </div>
  );
}
