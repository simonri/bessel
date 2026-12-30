import type {
  ListMailAccountsResponses,
  ListMailThreadsResponses,
  MailAccountSchema,
  MailCheckResponse,
  MailDetectResponse,
  MailMessageSchema,
  MailOutgoingSchema,
  MailThreadDetailSchema,
  MailThreadSchema,
} from "@bessel/client";
import { type DefaultBodyType, HttpResponse, http } from "msw";
import { answer } from "#.storybook/api";

const HOUR = 3_600_000;
/** The moment every story sees (.storybook/preview.tsx). */
const NOW = new Date("2026-10-05T09:30:00+02:00").getTime();
const ago = (hours: number) => new Date(NOW - hours * HOUR);

export const gmail: MailAccountSchema = {
  id: "a1",
  provider: "google",
  email: "sam@gmail.com",
  folders: [
    { id: "f1", name: "Inbox", role: "inbox", unread: 2 },
    { id: "f2", name: "Sent", role: "sent", unread: 0 },
    { id: "f6", name: "Drafts", role: "drafts", unread: 0 },
    { id: "f7", name: "Archive", role: "archive", unread: 0 },
    { id: "f8", name: "Spam", role: "junk", unread: 12 },
    { id: "f9", name: "Bin", role: "trash", unread: 0 },
    { id: "f3", name: "Receipts", role: null, unread: 0 },
    { id: "f10", name: "Travel", role: null, unread: 0 },
    { id: "f11", name: "Travel/Mountains", role: null, unread: 3 },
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
    {
      id: "f12",
      name: "A folder with a name longer than the sidebar is wide",
      role: null,
      unread: 1_204,
    },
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
const later = (
  id: string,
  who: string,
  subject: string,
  hours: number,
  rest: Partial<MailThreadSchema> = {},
): MailThreadSchema => ({
  ...newsletter,
  id,
  people: [{ name: who, address: `${id}@example.com` }],
  subject,
  last_at: ago(hours),
  ...rest,
});
/** An inbox as most are: a few letters among what machines send. */
export const everyday = [
  trip,
  later("d1", "Parcel Point", "Your parcel is ready to pick up", 2, {
    snippet: "Bring your ID to the counter before Friday",
    unread: true,
  }),
  later("d2", "Corner Grocery", "Receipt for your order", 4, {
    snippet: "Thank you for shopping with us",
  }),
  later("d3", "Lena Berg", "Keys for the weekend", 6, {
    unread: true,
    snippet: "I can leave them with the neighbour. When are you here?",
  }),
  later("d4", "Weekly Reader", "Seven long reads for a slow Sunday", 26, {
    snippet: "The lighthouse keeper who never left",
    unread: true,
  }),
  newsletter,
  later("d5", "Kim Lind", "Photos from the lake", 32, {
    has_attachments: true,
    message_count: 5,
    snippet: "Here they are! The last one is my favourite.",
  }),
  later("d6", "City Library", "Two books are due on Friday", 75, {
    snippet: "Renew them online if you need longer",
  }),
  later("d7", "Train Tickets", "Your ticket", 98, {
    snippet: "Platform 4, coach 12",
    has_attachments: true,
  }),
  later("d8", "Noor Haddad", "Lunch next week?", 120, {
    snippet: "Tuesday or Thursday, whichever suits you.",
  }),
  later("d9", "Photo Club", "Minutes from the last meeting", 24 * 20, {
    snippet: "Next time we meet by the harbour",
  }),
];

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

const quoted = (text: string, old: string) =>
  `<div dir="ltr">${text}</div><br><div class="gmail_quote"><div class="gmail_attr">On Monday, Robin Ek wrote:</div><blockquote class="gmail_quote">${old}</blockquote></div>`;
/** Letters of only words, each with the one before it quoted below. */
export const letters: MailThreadDetailSchema = {
  ...conversation,
  messages: [
    "Shall we go to the cabin in March?",
    "I'd love to. Which weekend?",
    "The second one, if the road is open by then.",
    "It was last year. I can ask the neighbour.",
    "Please do! And ask about the firewood.",
    "He says it's open, and there's plenty of wood.",
    "Perfect. Saturday works for me.<br><br>Shall I bring the skis?<br><br>Robin",
  ].map((text, i, all) => ({
    ...letter,
    id: `l${i}`,
    sender: i % 2 ? me : person,
    to: [i % 2 ? person : me],
    received_at: ago(60 - i * 9),
    text: text.replaceAll("<br>", " "),
    html: i ? quoted(text, all[i - 1]) : `<div>${text}</div>`,
  })),
};

/** Mails that in other hands would scroll by themselves, lose their colours or be cut off. */
export const stubborn: MailThreadDetailSchema = {
  ...conversation,
  messages: [
    `<style>html,body{height:100%!important}</style><div style="background-color:#003b95;color:#fff;padding:24px">As tall as the window<br>${"One line<br>".repeat(30)}The end</div>`,
    `<style>@media (prefers-color-scheme: dark){p{color:#fff!important}}</style><div style="background-color:#fafafa"><p style="color:#222">Has colours for a dark screen</p></div>`,
    `<div style="height:80px;overflow:auto;border:1px solid">${"A box with a scroll bar<br>".repeat(12)}</div>`,
    `<table width="600" style="background:#eee"><tr><td>Made for a wide window</td><td align="right">The far side</td></tr></table>`,
    `<div style="position:relative;height:40px">Something is placed below<div style="position:absolute;top:220px">Down here</div></div>`,
    `<style>html,body{height:100%!important}</style><div style="background-color:#eee">Short</div>`,
  ].map((html, i) => ({
    ...letter,
    id: `s${i}`,
    received_at: ago(60 - i * 9),
    unread: true,
    html,
  })),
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
  post<MailCheckResponse>("/v1/mail/check", {
    asked_at: ago(0),
    account_ids: [],
  }),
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
