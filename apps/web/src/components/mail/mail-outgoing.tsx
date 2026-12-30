import type { MailOutgoingSchema } from "@bessel/client";
import { Spinner } from "@bessel/ui/components/spinner";
import { AlertTriangle, Clock } from "lucide-react";
import { Notice, SoftButton } from "@/components/ui-kit";
import { draftFrom, type MailDraft } from "./mail-drafts";
import { MailRow } from "./mail-row";
import { peopleInShort } from "./mail-text";
import { useOutgoingMail, useTakeBackMail } from "./use-mail-actions";

const everyone = (mail: Pick<MailOutgoingSchema, "to" | "cc" | "bcc">) =>
  peopleInShort([...mail.to, ...mail.cc, ...mail.bcc]);

/** At zero it is next in line, and can be called back until it is picked up. */
const wait = (seconds: number) =>
  seconds <= 0
    ? "a moment"
    : seconds < 60
      ? `${seconds} s`
      : `${Math.ceil(seconds / 60)} min`;

function Outgoing({
  mail,
  onEdit,
}: {
  mail: MailOutgoingSchema;
  onEdit: (draft: MailDraft) => void;
}) {
  const path = { outgoing_id: mail.id };
  const takeBack = useTakeBackMail(() => onEdit(draftFrom(mail)));
  const putAway = useTakeBackMail(() => {});
  const busy = takeBack.isPending || putAway.isPending;
  const edit = (
    <SoftButton disabled={busy} onClick={() => takeBack.mutate({ path })}>
      {mail.status === "waiting" ? "Undo" : "Edit"}
    </SoftButton>
  );
  if (mail.status === "sending")
    return (
      <Notice flush className="px-4" icon={<Spinner />}>
        Sending to {everyone(mail)}…
      </Notice>
    );
  if (mail.status === "waiting")
    return (
      <Notice
        flush
        className="px-4"
        tone={mail.error ? "warning" : "info"}
        icon={mail.error ? <AlertTriangle /> : <Clock />}
        actions={edit}
      >
        {mail.error
          ? `Not sent to ${everyone(mail)} yet: ${mail.error}. Trying again in `
          : `Sending to ${everyone(mail)} in `}
        <span className="tabular-nums">{wait(mail.seconds_left)}</span>
      </Notice>
    );
  return (
    <Notice
      flush
      className="px-4"
      tone="warning"
      icon={<AlertTriangle />}
      actions={
        <>
          {edit}
          <SoftButton disabled={busy} onClick={() => putAway.mutate({ path })}>
            {mail.status === "unsure" ? "It was sent" : "Discard"}
          </SoftButton>
        </>
      }
    >
      {mail.status === "unsure"
        ? `The mail to ${everyone(mail)} may have been sent: ${mail.error}. Look in Sent, or ask them, before you send it again.`
        : `Not sent to ${everyone(mail)}: ${mail.error}.`}
    </Notice>
  );
}

/** What is on its way or got stuck, wherever on the page the user is. */
export function OutgoingMail({
  onEdit,
}: {
  onEdit: (draft: MailDraft) => void;
}) {
  return useOutgoingMail().map((mail) => (
    <Outgoing key={mail.id} mail={mail} onEdit={onEdit} />
  ));
}

export function StartedMail({
  drafts,
  onOpen,
}: {
  drafts: MailDraft[];
  onOpen: (draft: MailDraft) => void;
}) {
  return drafts.map((draft) => (
    <MailRow
      key={draft.id}
      title="Kept on this device until you send it"
      onOpen={() => onOpen(draft)}
      who={
        <span className="truncate">
          Draft{everyone(draft) && ` to ${everyone(draft)}`}
        </span>
      }
      subject={draft.subject || "No subject"}
      rest={draft.text}
    />
  ));
}
