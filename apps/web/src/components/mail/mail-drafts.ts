import type {
  MailAttachmentSchema,
  MailFileSchema,
  MailOutgoingSchema,
  MailPersonSchema,
} from "@bessel/client";
import { useCallback, useState } from "react";
import { userStorage } from "@/lib/user-storage";

/** A mail being written. Kept on this device until it is sent, so that nothing typed is lost. */
export interface MailDraft {
  /** Also what tells the server that a second try is the same mail. */
  id: string;
  accountId: string;
  /** The conversation and the message it answers. */
  threadId: string | null;
  answers: string | null;
  to: MailPersonSchema[];
  cc: MailPersonSchema[];
  bcc: MailPersonSchema[];
  subject: string;
  text: string;
  /** The message it passes on, and which of that one's files come along. */
  forwards: string | null;
  forwarded: MailAttachmentSchema[];
  /** Uploaded already; the draft only knows their names. */
  files: MailFileSchema[];
}

const KEY = "bessel:mail-drafts";

const EMPTY = {
  threadId: null,
  answers: null,
  to: [],
  cc: [],
  bcc: [],
  subject: "",
  text: "",
  forwards: null,
  forwarded: [],
  files: [],
};

function read(): MailDraft[] {
  try {
    const kept = JSON.parse(userStorage.getItem(KEY) ?? "[]");
    // Those from before there were files have none of the newer fields.
    return Array.isArray(kept) ? kept.map((d) => ({ ...EMPTY, ...d })) : [];
  } catch {
    return [];
  }
}

export const newDraft = (
  accountId: string,
  start: Partial<MailDraft> = {},
): MailDraft => ({
  id: crypto.randomUUID(),
  accountId,
  ...EMPTY,
  ...start,
});

/** What was called back, or couldn't be sent, to go on with. */
export const draftFrom = (mail: MailOutgoingSchema): MailDraft =>
  newDraft(mail.account_id, {
    threadId: mail.thread_id,
    answers: mail.answers,
    to: mail.to,
    cc: mail.cc,
    bcc: mail.bcc,
    subject: mail.subject ?? "",
    text: mail.text,
    forwards: mail.forwards,
    forwarded: mail.forwarded,
    files: mail.files,
  });

/** Whether there is anything in it that the user would miss. */
export const hasWords = (draft: MailDraft) =>
  draft.text.trim() !== "" ||
  draft.files.length > 0 ||
  (draft.answers === null &&
    ((draft.forwards === null && draft.subject.trim() !== "") ||
      draft.to.length + draft.cc.length + draft.bcc.length > 0));

/** Read again before each change: another window may be writing too. */
export function useMailDrafts() {
  const [drafts, setDrafts] = useState(read);
  const change = useCallback((to: (kept: MailDraft[]) => MailDraft[]) => {
    const next = to(read());
    userStorage.setItem(KEY, JSON.stringify(next));
    setDrafts(next);
  }, []);
  const save = useCallback(
    (draft: MailDraft) =>
      change((kept) =>
        kept.some((d) => d.id === draft.id)
          ? kept.map((d) => (d.id === draft.id ? draft : d))
          : [...kept, draft],
      ),
    [change],
  );
  /** For what arrives later: the rest may have been changed meanwhile. */
  const update = useCallback(
    (id: string, to: (draft: MailDraft) => MailDraft) =>
      change((kept) => kept.map((d) => (d.id === id ? to(d) : d))),
    [change],
  );
  const remove = useCallback(
    (id: string) => change((kept) => kept.filter((d) => d.id !== id)),
    [change],
  );
  return { drafts, save, update, remove };
}
