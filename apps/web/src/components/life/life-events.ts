import type {
  DatePrecision,
  EventBrief,
  MemoryEventCategory,
} from "@bessel/client";
import { differenceInYears, format } from "date-fns";
import { fromApiDate } from "@/lib/local-day";

export const CATEGORIES: { value: MemoryEventCategory; label: string }[] = [
  { value: "other", label: "Something else" },
  { value: "birth", label: "Born" },
  { value: "move", label: "Moved" },
  { value: "work", label: "Work" },
  { value: "education", label: "School" },
  { value: "relationship", label: "Relationship" },
  { value: "family", label: "Family" },
  { value: "health", label: "Health" },
  { value: "travel", label: "Travel" },
  { value: "milestone", label: "Milestone" },
  { value: "decision", label: "Decision" },
];

export const PRECISIONS: { value: DatePrecision; label: string }[] = [
  { value: "day", label: "The day" },
  { value: "month", label: "Only the month" },
  { value: "year", label: "Only the year" },
];

type Dated = Pick<
  EventBrief,
  "happened_on" | "ended_on" | "precision" | "approximate"
>;

const SPAN: Record<DatePrecision, string> = {
  day: "d MMM",
  month: "MMM",
  year: "yyyy",
};

/** When it happened, saying no more than is known: "Sat 19 Dec", "around 2009", "Jun 2022 - Feb 2024". */
export function eventDays(event: Dated, withYear = false): string {
  const { precision } = event;
  const from = fromApiDate(event.happened_on);
  const to = event.ended_on ? fromApiDate(event.ended_on) : null;
  const around = event.approximate ? "Around " : "";
  const one =
    precision === "year"
      ? "yyyy"
      : precision === "month"
        ? "MMM yyyy"
        : withYear
          ? "d MMM yyyy"
          : "EEE d MMM";
  if (!to || format(from, one) === format(to, one))
    return around + format(from, one);
  const years = withYear || from.getFullYear() !== to.getFullYear();
  const span =
    precision !== "year" && years ? `${SPAN[precision]} yyyy` : SPAN[precision];
  return `${around}${format(from, span)} - ${format(to, span)}`;
}

/**
 * Events under the month they began in, or the year when that is all that's
 * known, in the order given; what hasn't happened yet comes under "Coming up".
 */
export function byMonth(
  events: EventBrief[],
  today: string,
): { label: string; events: EventBrief[] }[] {
  const groups = new Map<string, EventBrief[]>();
  for (const event of events) {
    const day = fromApiDate(event.happened_on);
    const label =
      format(day, "yyyy-MM-dd") > today
        ? "Coming up"
        : format(day, event.precision === "year" ? "yyyy" : "MMMM yyyy");
    groups.set(label, [...(groups.get(label) ?? []), event]);
  }
  return [...groups].map(([label, items]) => ({ label, events: items }));
}

/** "1998-05-03", or "--05-03" when the year isn't known. */
export function birthdayText(birthday: string, today: Date): string {
  const [year, month, day] = birthday.replace(/^--/, "0-").split("-");
  const date = new Date(Number(year) || 2000, Number(month) - 1, Number(day));
  return Number(year)
    ? `${format(date, "d MMM yyyy")} (${differenceInYears(today, date)})`
    : format(date, "d MMM");
}

const SITES: Record<string, string> = {
  instagram: "https://www.instagram.com/",
  x: "https://x.com/",
  twitter: "https://x.com/",
  tiktok: "https://www.tiktok.com/@",
  facebook: "https://www.facebook.com/",
  linkedin: "https://www.linkedin.com/in/",
  youtube: "https://www.youtube.com/@",
  twitch: "https://www.twitch.tv/",
  github: "https://github.com/",
  telegram: "https://t.me/",
};

/** Where an account is, from its address or, for sites we know, its user name. */
export function socialUrl(social: {
  platform: string;
  handle: string | null;
  url: string | null;
}): string | null {
  if (social.url) return social.url;
  const site = SITES[social.platform.trim().toLowerCase()];
  return site && social.handle
    ? site + encodeURIComponent(social.handle)
    : null;
}

/**
 * What makes the story, newest year first: chapters and what mattered, without
 * the diary or what's still to come.
 */
export function storyYears(
  events: readonly EventBrief[],
  today: string,
): { year: number; events: EventBrief[] }[] {
  const years = new Map<number, EventBrief[]>();
  const newestFirst = [...events].sort(
    (a, b) => b.happened_on.getTime() - a.happened_on.getTime(),
  );
  for (const event of newestFirst) {
    const day = fromApiDate(event.happened_on);
    if (
      event.kind === "day" ||
      (event.kind === "event" && event.importance < 3) ||
      format(day, "yyyy-MM-dd") > today
    )
      continue;
    const year = day.getFullYear();
    years.set(year, [...(years.get(year) ?? []), event]);
  }
  return [...years]
    .map(([year, items]) => ({ year, events: items }))
    .sort((a, b) => b.year - a.year);
}
