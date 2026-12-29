import type {
  ListMailAccountsResponses,
  ListMailThreadsResponses,
  MailAccountSchema,
  MailDetectResponse,
  MailMessageSchema,
  MailOutgoingSchema,
  MailThreadDetailSchema,
  MailThreadSchema,
} from "@bessel/client";
import { type DefaultBodyType, HttpResponse, http } from "msw";
import { answer } from "#.storybook/api";

const HOUR = 3_600_000;
const ago = (hours: number) => new Date(Date.now() - hours * HOUR);

export const gmail: MailAccountSchema = {
  id: "a1",
  provider: "google",
  email: "sam@gmail.com",
  folders: [
    { id: "f1", name: "Inbox", role: "inbox", unread: 2 },
    { id: "f2", name: "Sent", role: "sent", unread: 0 },
    { id: "f3", name: "Receipts", role: null, unread: 0 },
  ],
  message_count: 4_210,
  fetching: false,
  last_synced_at: ago(0),
  changed_at: ago(1),
  error: null,
  needs_reconnect: false,
};
export const icloud: MailAccountSchema = {
  ...gmail,
  id: "a2",
  provider: "icloud",
  email: "sam@icloud.com",
  folders: [
    { id: "f4", name: "Inbox", role: "inbox", unread: 1 },
    { id: "f5", name: "Junk", role: "junk", unread: 4 },
  ],
};

export const trip: MailThreadSchema = {
  id: "t1",
  account_id: "a1",
  subject: "The cabin in March",
  people: [
    { name: "Robin Ek", address: "robin@example.com" },
    { name: "Kim Lind", address: "kim@example.com" },
  ],
  snippet: "Saturday works for me. Shall I bring the skis?",
  last_at: ago(1),
  message_count: 3,
  unread: true,
  flagged: true,
  has_attachments: true,
};
export const newsletter: MailThreadSchema = {
  ...trip,
  id: "t2",
  account_id: "a2",
  subject: "Everything new this week",
  people: [{ name: "The Garden Shop", address: "news@example.com" }],
  snippet: "Bulbs, pots and a longer light",
  last_at: ago(30),
  message_count: 1,
  unread: false,
  flagged: false,
  has_attachments: false,
};
export const long: MailThreadSchema = {
  ...newsletter,
  id: "t3",
  subject: `Re: Re: Fwd: ${"A subject that goes on for longer than anyone would read ".repeat(3)}`,
  people: [
    { name: null, address: `${"unbroken".repeat(9)}@example.com` },
    { name: "Someone With A Rather Long Name", address: "long@example.com" },
  ],
  last_at: ago(24 * 400),
};

const person = { name: "Robin Ek", address: "robin@example.com" };
const me = { name: "Sam", address: "sam@gmail.com" };
export const letter: MailMessageSchema = {
  id: "m1",
  sender: person,
  to: [me],
  cc: [],
  received_at: ago(50),
  unread: false,
  draft: false,
  junk: false,
  text: "Shall we go in March?\n\nThe map: https://example.com/map",
  html: null,
  has_remote_pictures: false,
  attachments: [],
  missing: null,
  reply_to: [person],
  reply_all_cc: [],
};
export const designed: MailMessageSchema = {
  ...letter,
  id: "m2",
  unread: true,
  received_at: ago(1),
  cc: [{ name: "Kim Lind", address: "kim@example.com" }],
  reply_all_cc: [{ name: "Kim Lind", address: "kim@example.com" }],
  text: "Saturday works for me.",
  html: '<table width="760" bgcolor="#eef3ea"><tr><td style="padding:24px"><h1>Saturday works for me</h1><p>Shall I bring <a href="https://example.com/skis">the skis</a>?</p><img src="https://example.com/a" width="700" height="80" alt="Skis"></td></tr></table>',
  has_remote_pictures: true,
  attachments: [
    {
      number: 0,
      name: "Packing list.pdf",
      content_type: "application/pdf",
      size: 182_400,
      content_id: null,
    },
    {
      number: 1,
      name: `${"a-very-long-file-name-".repeat(5)}.xlsx`,
      content_type: "application/octet-stream",
      size: 3_400_000,
      content_id: null,
    },
  ],
};
export const conversation: MailThreadDetailSchema = {
  id: "t1",
  account_id: "a1",
  subject: "The cabin in March",
  roles: ["inbox", "sent"],
  messages: [
    letter,
    { ...letter, id: "m3", sender: me, to: [person], draft: true },
    designed,
  ],
};

export const outgoing: MailOutgoingSchema = {
  id: "o1",
  account_id: "a1",
  thread_id: null,
  status: "waiting",
  seconds_left: 8,
  error: null,
  to: [person],
  cc: [],
  bcc: [],
  subject: "Skis",
  text: "Yes, bring them",
  answers: null,
  forwards: null,
  forwarded_files: [],
  forwarded: [],
  file_ids: [],
  files: [],
};

export const post = <T>(path: string, body: T, status = 200) =>
  http.post(`*${path}`, () =>
    HttpResponse.json(body as DefaultBodyType, { status }),
  );

export const mailbox = (
  accounts: MailAccountSchema[],
  threads: MailThreadSchema[] = [],
  detail: MailThreadDetailSchema = conversation,
  unsent: MailOutgoingSchema[] = [],
) => [
  answer("/v1/mail/outgoing", { outgoing: unsent }),
  answer("/v1/mail/people", {
    people: [person, { name: null, address: "robert@example.com" }],
  }),
  answer<ListMailAccountsResponses[200]>("/v1/mail/accounts", {
    accounts,
    show_pictures: false,
  }),
  answer<ListMailThreadsResponses[200]>("/v1/mail/threads", {
    threads,
    next_cursor: null,
  }),
  answer<MailThreadDetailSchema>("/v1/mail/threads/:id", detail),
  answer("/v1/calendars/accounts", []),
  http.put("*/v1/mail/settings", () =>
    HttpResponse.json({ show_pictures: true }),
  ),
  http.post("*/v1/mail/check", () => new HttpResponse(null, { status: 202 })),
  http.patch(
    "*/v1/mail/threads/:id",
    () => new HttpResponse(null, { status: 204 }),
  ),
];

export const found = (
  answer: Partial<MailDetectResponse>,
): MailDetectResponse => ({
  provider: "icloud",
  name: "iCloud",
  connected: false,
  reuses_calendar: false,
  needs_apple_address: false,
  ...answer,
});
