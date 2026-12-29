import type { MailPersonSchema, MailThreadSchema } from "@bessel/client";
import { format, isSameDay, isSameYear } from "date-fns";

export const personName = (person: MailPersonSchema): string =>
  person.name || person.address || "No sender";

export const initial = (name: string): string =>
  (name.match(/[\p{L}\p{N}]/u)?.[0] ?? "?").toUpperCase();

/** Who is in a conversation: the whole name when it's one person, first names when there are more. */
export function threadPeople({ people }: MailThreadSchema): string {
  if (people.length === 0) return "No one";
  if (people.length === 1) return personName(people[0]);
  return people
    .map((p) =>
      p.name && !p.name.includes(",") ? p.name.split(" ")[0] : personName(p),
    )
    .join(", ");
}

/** The time today, then the day, then the day with its year. */
export function mailDate(at: Date, now = new Date()): string {
  if (isSameDay(at, now)) return format(at, "HH:mm");
  return format(at, isSameYear(at, now) ? "d MMM" : "d MMM yyyy");
}

export function fileSize(bytes: number): string {
  if (bytes < 1000) return `${bytes} B`;
  if (bytes < 999_500) return `${Math.round(bytes / 1000)} kB`;
  return `${(bytes / 1_000_000).toFixed(1)} MB`;
}
