import type { MailPersonSchema, MailThreadSchema } from "@bessel/client";
import { format, isSameDay, isSameYear } from "date-fns";

export const personName = (person: MailPersonSchema): string =>
  person.name || person.address || "No sender";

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

/** The letter that stands for someone. */
export const initial = (name: string): string =>
  name.match(/[\p{L}\p{N}]/u)?.[0].toUpperCase() ?? "?";

/** The time today, then the day, then the day with its year. */
export function mailDate(at: Date, now = new Date()): string {
  if (isSameDay(at, now)) return format(at, "HH:mm");
  return format(at, isSameYear(at, now) ? "d MMM" : "d MMM yyyy");
}

/** Names, with "you" for the user. */
export const peopleNamed = (
  people: MailPersonSchema[],
  own: ReadonlySet<string>,
): string =>
  people
    .map((p) =>
      own.has(p.address?.toLowerCase() ?? "") ? "you" : personName(p),
    )
    .join(", ");

export function fileSize(bytes: number): string {
  if (bytes < 1000) return `${bytes} B`;
  if (bytes < 999_500) return `${Math.round(bytes / 1000)} kB`;
  return `${(bytes / 1_000_000).toFixed(1)} MB`;
}

const ADDRESS =
  /^[^\s@<>(),;:"[\]\\]+@[^\s@<>(),;:"[\]\\]+\.[^\s@<>(),;:"[\]\\.]+$/;

/** `anna@example.com` or `Anna Berg <anna@example.com>`. */
export function parsePerson(words: string): MailPersonSchema | null {
  const text = words.trim();
  const named = text.match(/^"?([^"<]*)"?\s*<([^<>]+)>$/);
  const address = (named ? named[2] : text).trim();
  if (!ADDRESS.test(address)) return null;
  return { name: named?.[1].trim() || null, address };
}

/** What a mail can hold: Gmail and iCloud take about 25 MB, and files grow by a third on the way. */
export const MAX_FILES_BYTES = 18_000_000;

export const forwardSubject = (subject: string): string =>
  /^\s*(fwd?|vb|vs)\s*:/i.test(subject) ? subject : `Fwd: ${subject}`.trim();

/** Several addresses at once, as pasted from elsewhere. `rest` is what isn't one. */
export function splitPeople(words: string): {
  people: MailPersonSchema[];
  rest: string;
} {
  const people: MailPersonSchema[] = [];
  const rest: string[] = [];
  // A comma inside a quoted name belongs to it.
  for (const part of words.match(/(?:"[^"]*"|[^,;\n])+/g) ?? []) {
    const person = parsePerson(part);
    if (person) people.push(person);
    else if (part.trim()) rest.push(part.trim());
  }
  return { people, rest: rest.join(", ") };
}

/** "Anna", "Anna and Bo" or "Anna and 3 more". */
export function peopleInShort(people: MailPersonSchema[]): string {
  if (people.length <= 2) return people.map(personName).join(" and ");
  return `${personName(people[0])} and ${people.length - 1} more`;
}
