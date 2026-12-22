import {
  getAccountsOverviewOptions,
  getContactRemindersOptions,
  listCalendarAccountsOptions,
  listCalendarEventsOptions,
  type TaskSchema,
} from "@bessel/client";
import { useQuery } from "@tanstack/react-query";
import { differenceInCalendarDays, format, parseISO } from "date-fns";
import type { CalendarEvent } from "@/components/calendar/calendar-types";
import {
  toCalendarEvent,
  useCalendarAccounts,
} from "@/components/calendar/use-calendar-data";
import { describeDate } from "@/components/contacts/contact-meta";
import { MeetingBrief } from "@/components/contacts/meeting-brief";
import { useRecurring } from "@/components/recurring/use-recurring";
import { useOpenSettings } from "@/components/settings-dialog";
import { SoftButton } from "@/components/ui-kit";
import { useSettings } from "@/hooks/use-settings";
import { client } from "@/lib/client";
import { fromApiDate } from "@/lib/local-day";
import { Amount } from "@/lib/privacy";
import { Block } from "./block";
import { useGetStarted } from "./get-started";
import { type AgendaItem, weekAgenda } from "./today-summary";
import { useLifeEvents } from "./use-life-events";

const HOUR = 3600;
const WEEK = 8 * 24 * HOUR;

/** Everything dated in the week ahead, from every page that has dates. */
function useWeekAgenda(now: Date, tasks: readonly TaskSchema[]): AgendaItem[] {
  // Rounded to the hour so the query key stays the same while the clock ticks.
  const hour = Math.floor(now.getTime() / 1000 / HOUR) * HOUR;
  const { data: calendars } = useQuery(listCalendarAccountsOptions({ client }));
  const { data: calendar } = useQuery(
    listCalendarEventsOptions({
      client,
      query: { start_ts: hour - 12 * HOUR, end_ts: hour + WEEK },
    }),
  );
  const life = useLifeEvents();
  const { settings } = useSettings();
  const { data: recurring } = useRecurring();
  const { data: overview } = useQuery(getAccountsOverviewOptions({ client }));
  const { data: reminders } = useQuery(
    getContactRemindersOptions({ client, query: { days: 7 } }),
  );

  const items = weekAgenda({
    now,
    events: (calendar?.events ?? [])
      .map(toCalendarEvent)
      .filter((e): e is CalendarEvent => e !== null),
    calendars: new Set(
      (calendars?.accounts ?? []).flatMap((a) =>
        a.calendars.filter((c) => !c.hidden && c.writable).map((c) => c.id),
      ),
    ),
    life,
    bills: recurring?.upcoming ?? [],
    accounts: overview?.accounts ?? [],
    tasks,
    showSensitive: settings.showSensitive,
  });
  const birthdays = (reminders?.dates ?? []).map((d) => ({
    id: `person-${d.contact.id}-${d.label}`,
    day: format(fromApiDate(d.on), "yyyy-MM-dd"),
    time: null,
    title: `${d.contact.display_name} - ${describeDate(d.label, d.years)}`,
  }));
  return [...items, ...birthdays].sort((a, b) => a.day.localeCompare(b.day));
}

function dayLabel(day: string, now: Date): string {
  const date = parseISO(day);
  const days = differenceInCalendarDays(date, now);
  if (days === 0) return "Today";
  if (days === 1) return "Tomorrow";
  return format(date, "EEE d MMM");
}

function Item({ item, brief }: { item: AgendaItem; brief: boolean }) {
  return (
    <li>
      <div className="flex items-center justify-between gap-3 text-13">
        <span className="min-w-0 text-white/85">{item.title}</span>
        {item.time && (
          <span className="shrink-0 tabular-nums text-white/60">
            {item.time}
          </span>
        )}
        {item.bill && (
          <Amount
            value={-item.bill.amount}
            currency={item.bill.currency}
            className="shrink-0 text-white/60"
          />
        )}
      </div>
      {item.bill?.short && (
        <p className="text-12 text-warning">
          Not enough on {item.bill.short} to cover it
        </p>
      )}
      {brief && item.calendarEventId && (
        <MeetingBrief eventId={item.calendarEventId} />
      )}
    </li>
  );
}

export function AgendaBlock({
  now,
  tasks,
}: {
  now: Date;
  tasks: readonly TaskSchema[];
}) {
  const items = useWeekAgenda(now, tasks);
  const { accounts, isLoading } = useCalendarAccounts();
  const openSettings = useOpenSettings();
  // The get started card above already offers to connect one.
  const onboarding = useGetStarted().shown;
  const days = [...new Set(items.map((item) => item.day))];
  const next = items.find((item) => item.calendarEventId && item.time);

  return (
    <Block title="The week ahead" page="calendar">
      {!isLoading && accounts.length === 0 && (
        <div className="mb-2 flex items-center justify-between gap-3">
          <p className="text-13 text-white/45">No calendar connected yet.</p>
          {!onboarding && (
            <SoftButton onClick={() => openSettings("integrations", "add")}>
              Connect a calendar
            </SoftButton>
          )}
        </div>
      )}
      {days.length === 0 ? (
        accounts.length > 0 && (
          <p className="text-13 text-white/45">
            Nothing with a date in the next seven days.
          </p>
        )
      ) : (
        <div className="flex flex-col gap-3">
          {days.map((day) => (
            <section
              key={day}
              aria-label={dayLabel(day, now)}
              className="grid grid-cols-[6rem_1fr] gap-3"
            >
              <h4 className="text-12 leading-5 text-white/45">
                {dayLabel(day, now)}
              </h4>
              <ul className="flex min-w-0 flex-col gap-1.5">
                {items
                  .filter((item) => item.day === day)
                  .map((item) => (
                    <Item key={item.id} item={item} brief={item === next} />
                  ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </Block>
  );
}
