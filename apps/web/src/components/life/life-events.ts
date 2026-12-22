import type { EventBrief } from "@bessel/client";
import { format } from "date-fns";
import { fromApiDate } from "@/lib/local-day";

export function eventDays(
  event: Pick<EventBrief, "happened_on" | "ended_on">,
): string {
  const from = fromApiDate(event.happened_on);
  if (!event.ended_on || +event.ended_on === +event.happened_on)
    return format(from, "EEE d MMM");
  const to = fromApiDate(event.ended_on);
  const sameYear = from.getFullYear() === to.getFullYear();
  return `${format(from, sameYear ? "d MMM" : "d MMM yyyy")} - ${format(to, sameYear ? "d MMM" : "d MMM yyyy")}`;
}

/** Events under the month they began in, in the order given; what hasn't happened yet comes under "Coming up". */
export function byMonth(
  events: EventBrief[],
  today: string,
): { label: string; events: EventBrief[] }[] {
  const groups: { label: string; events: EventBrief[] }[] = [];
  for (const event of events) {
    const day = fromApiDate(event.happened_on);
    const label =
      format(day, "yyyy-MM-dd") > today
        ? "Coming up"
        : format(day, "MMMM yyyy");
    const last = groups.at(-1);
    if (last?.label === label) last.events.push(event);
    else groups.push({ label, events: [event] });
  }
  return groups;
}

/** "1998-05-03", or "--05-03" when the year isn't known. */
export function birthdayText(birthday: string): string {
  const [year, month, day] = birthday.replace(/^--/, "0-").split("-");
  const date = new Date(Number(year) || 2000, Number(month) - 1, Number(day));
  return format(date, Number(year) ? "d MMM yyyy" : "d MMM");
}
