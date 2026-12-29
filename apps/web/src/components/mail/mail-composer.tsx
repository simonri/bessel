import type { MailAccountSchema } from "@bessel/client";
import { Spinner } from "@bessel/ui/components/spinner";
import { Textarea } from "@bessel/ui/components/textarea";
import { Send, Trash2, X } from "lucide-react";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import {
  Card,
  IconButton,
  LinkButton,
  OptionSelect,
  PrimaryButton,
  QuietButton,
  TextInput,
} from "@/components/ui-kit";
import { errorDetail } from "@/lib/api-error";
import type { MailDraft } from "./mail-drafts";
import { MailPeopleInput } from "./mail-people-input";
import { splitPeople } from "./mail-text";
import { useSendMail } from "./use-mail-actions";

const KINDS = ["to", "cc", "bcc"] as const;
const LABEL = { to: "To", cc: "Cc", bcc: "Bcc" };

/** Writes a new mail or an answer. Sent only by the user's click, and it can be called back for ten seconds. */
export function MailComposer({
  draft,
  accounts,
  onChange,
  onClose,
  onDiscard,
  onSent,
}: {
  draft: MailDraft;
  accounts: MailAccountSchema[];
  onChange: (draft: MailDraft) => void;
  onClose: () => void;
  onDiscard: () => void;
  onSent: () => void;
}) {
  const reply = draft.answers !== null;
  const [typed, setTyped] = useState({ to: "", cc: "", bcc: "" });
  const [copies, setCopies] = useState(draft.cc.length + draft.bcc.length > 0);
  const [problem, setProblem] = useState<string | null>(null);
  const send = useSendMail(onSent);
  const text = useRef<HTMLTextAreaElement>(null);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    box.current?.scrollIntoView?.({ block: "nearest" });
    if (reply) text.current?.focus();
  }, [reply]);

  const submit = () => {
    if (send.isPending) return;
    // What was typed without being finished with Enter or a comma counts too.
    const full = { ...draft };
    for (const kind of KINDS) {
      const { people, rest } = splitPeople(typed[kind]);
      if (rest) {
        setProblem(`"${rest}" isn't an email address.`);
        return;
      }
      full[kind] = [...draft[kind], ...people];
    }
    if (full.to.length + full.cc.length + full.bcc.length === 0) {
      setProblem("Say who it is for.");
      return;
    }
    setProblem(null);
    setTyped({ to: "", cc: "", bcc: "" });
    onChange(full);
    send.mutate(full, {
      onError: (error) => setProblem(errorDetail(error, "Couldn't send it")),
    });
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Enter" || !(event.ctrlKey || event.metaKey)) return;
    event.preventDefault();
    submit();
  };

  return (
    <div ref={box} className="mt-3 scroll-mb-3" onKeyDown={onKeyDown}>
      <Card
        title={reply ? "Your answer" : "New mail"}
        action={
          <IconButton
            aria-label="Close and keep what is written"
            onClick={onClose}
          >
            <X />
          </IconButton>
        }
      >
        <div className="flex flex-col gap-2">
          {!reply && accounts.length > 1 && (
            <div className="flex items-center gap-2 text-12 text-muted">
              <span className="w-8 shrink-0">From</span>
              <OptionSelect
                aria-label="From"
                className="min-w-0 flex-1"
                value={draft.accountId}
                onChange={(accountId) => onChange({ ...draft, accountId })}
                options={accounts.map((a) => ({ value: a.id, label: a.email }))}
              />
            </div>
          )}
          {KINDS.filter((kind) => kind === "to" || copies).map((kind) => (
            <div
              key={kind}
              className="flex items-center gap-2 text-12 text-muted"
            >
              <span className="w-8 shrink-0">{LABEL[kind]}</span>
              <MailPeopleInput
                label={LABEL[kind]}
                autoFocus={kind === "to" && !reply && draft.to.length === 0}
                people={draft[kind]}
                typed={typed[kind]}
                onPeople={(people) => onChange({ ...draft, [kind]: people })}
                onTyped={(words) =>
                  setTyped((old) => ({ ...old, [kind]: words }))
                }
              />
              {kind === "to" && !copies && (
                <LinkButton
                  aria-label="Add copies"
                  onClick={() => setCopies(true)}
                >
                  Cc
                </LinkButton>
              )}
            </div>
          ))}
          {!reply && (
            <TextInput
              aria-label="Subject"
              placeholder="Subject"
              maxLength={900}
              value={draft.subject}
              onChange={(e) => onChange({ ...draft, subject: e.target.value })}
            />
          )}
          <Textarea
            ref={text}
            aria-label="Text"
            className="max-h-[60vh] min-h-32"
            value={draft.text}
            onChange={(e) => onChange({ ...draft, text: e.target.value })}
          />
          {problem && (
            <p role="alert" className="text-12 wrap-anywhere text-danger">
              {problem}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <PrimaryButton disabled={send.isPending} onClick={submit}>
              {send.isPending ? <Spinner /> : <Send />}
              {reply || draft.subject.trim()
                ? "Send"
                : "Send without a subject"}
            </PrimaryButton>
            <p className="min-w-0 flex-1 text-12 text-muted">
              {reply && "The mail you answer is quoted below. "}
              You can take it back for 10 seconds.
            </p>
            <QuietButton onClick={onDiscard}>
              <Trash2 />
              Discard
            </QuietButton>
          </div>
        </div>
      </Card>
    </div>
  );
}
