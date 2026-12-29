import type { MailOutgoingSchema, MailPersonSchema } from "@bessel/client";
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
}

const KEY = "bessel:mail-drafts";

function read(): MailDraft[] {
  try {
    const kept = JSON.parse(userStorage.getItem(KEY) ?? "[]");
    return Array.isArray(kept) ? kept : [];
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
  threadId: null,
  answers: null,
  to: [],
  cc: [],
  bcc: [],
  subject: "",
  text: "",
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
  });

/** Whether there is anything in it that the user would miss. */
export const hasWords = (draft: MailDraft) =>
  draft.text.trim() !== "" ||
  (draft.answers === null &&
    (draft.subject.trim() !== "" ||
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
  const remove = useCallback(
    (id: string) => change((kept) => kept.filter((d) => d.id !== id)),
    [change],
  );
  return { drafts, save, remove };
}
