import type { MailAccountSchema } from "@bessel/client";
import { Spinner } from "@bessel/ui/components/spinner";
import { INLINE_FIELD_STYLE } from "@bessel/ui/lib/control-style";
import { Paperclip, Send, Trash2, X } from "lucide-react";
import {
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  Card,
  IconButton,
  LinkButton,
  OptionSelect,
  PrimaryButton,
  QuietButton,
  RemovableChip,
} from "@/components/ui-kit";
import { errorDetail } from "@/lib/api-error";
import { cn } from "@/lib/utils";
import type { MailDraft } from "./mail-drafts";
import { MailPeopleInput } from "./mail-people-input";
import {
  fileSize,
  MAX_FILES_BYTES,
  peopleInShort,
  splitPeople,
} from "./mail-text";
import { useMailFiles, useSendMail } from "./use-mail-actions";

const KINDS = ["to", "cc", "bcc"] as const;
const LABEL = { to: "To", cc: "Cc", bcc: "Bcc" };

/** One sheet with lines between, as paper is. */
const LINE =
  "flex min-h-10 items-center gap-2 border-b border-white/[0.07] py-1 text-13 text-muted";
const OPEN_FIELD =
  "rounded-none hover:bg-transparent focus-visible:bg-transparent";

/** Writes a new mail or an answer. Sent only by the user's click, and it can be called back for ten seconds. */
export function MailComposer({
  draft,
  accounts,
  onChange,
  onLater,
  onClose,
  onDiscard,
  onSent,
}: {
  draft: MailDraft;
  accounts: MailAccountSchema[];
  onChange: (draft: MailDraft) => void;
  /** Changes the draft as it is by then. */
  onLater: (change: (draft: MailDraft) => MailDraft) => void;
  onClose: () => void;
  onDiscard: () => void;
  onSent: () => void;
}) {
  const reply = draft.answers !== null;
  const original = reply || draft.forwards !== null;
  const [typed, setTyped] = useState({ to: "", cc: "", bcc: "" });
  const [shown, setShown] = useState({
    to: true,
    cc: draft.cc.length > 0,
    bcc: draft.bcc.length > 0,
  });
  // An answer mostly goes to whom it should: it says who, and the fields wait for a press.
  const [addressing, setAddressing] = useState(!reply || draft.to.length === 0);
  const [problem, setProblem] = useState<string | null>(null);
  const send = useSendMail(onSent);
  const { uploading, upload, forget } = useMailFiles((file) =>
    onLater((now) => ({ ...now, files: [...now.files, file] })),
  );
  const chooser = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const text = useRef<HTMLTextAreaElement>(null);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    box.current?.scrollIntoView?.({ block: "nearest" });
    if (reply) text.current?.focus();
  }, [reply]);

  const submit = () => {
    if (send.isPending || uploading.length > 0) return;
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
  const attach = async (chosen: File[]) => {
    if (chosen.length === 0) return;
    const held = [...draft.files, ...draft.forwarded, ...chosen];
    if (held.reduce((sum, f) => sum + f.size, 0) > MAX_FILES_BYTES) {
      setProblem(
        `${chosen.length === 1 ? `${chosen[0].name} doesn't` : "Those files don't"} fit: a mail can hold ${fileSize(MAX_FILES_BYTES)} of files.`,
      );
      return;
    }
    setProblem(null);
    const failed = await upload(chosen);
    if (failed.length > 0) setProblem(failed.join(" "));
  };
  const onPaste = (event: ClipboardEvent) => {
    const files = [...event.clipboardData.files];
    // Copied from a document, words come with a picture of themselves.
    if (files.length === 0 || event.clipboardData.getData("text/plain")) return;
    event.preventDefault();
    void attach(files);
  };
  const drop = {
    onDragOver: (event: DragEvent) => {
      if (!event.dataTransfer.types.includes("Files")) return;
      event.preventDefault();
      setOver(true);
    },
    onDragLeave: (event: DragEvent) => {
      if (!event.currentTarget.contains(event.relatedTarget as Node | null))
        setOver(false);
    },
    onDrop: (event: DragEvent) => {
      setOver(false);
      if (event.dataTransfer.files.length === 0) return;
      event.preventDefault();
      void attach([...event.dataTransfer.files]);
    },
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Enter" || !(event.ctrlKey || event.metaKey)) return;
    event.preventDefault();
    submit();
  };

  return (
    <div
      ref={box}
      className={cn(
        "scroll-mb-3 rounded-xl",
        over && "ring-1 ring-primary-500",
      )}
      onKeyDown={onKeyDown}
      onPaste={onPaste}
      {...drop}
    >
      <Card
        title={
          reply && !addressing
            ? `Reply to ${peopleInShort([...draft.to, ...draft.cc, ...draft.bcc])}`
            : reply
              ? "Reply"
              : draft.forwards
                ? "Forward"
                : "New mail"
        }
        action={
          <span className="flex shrink-0 items-center gap-2">
            {!addressing && (
              <LinkButton onClick={() => setAddressing(true)}>
                Change recipients
              </LinkButton>
            )}
            <IconButton
              aria-label="Close and keep what is written"
              onClick={onClose}
            >
              <X />
            </IconButton>
          </span>
        }
      >
        <div className="flex flex-col gap-3">
          {(addressing || !reply) && (
            <div>
              {!reply && accounts.length > 1 && (
                <div className={LINE}>
                  <span className="w-8 shrink-0">From</span>
                  <OptionSelect
                    aria-label="From"
                    className="min-w-0 flex-1 border-0 bg-transparent px-1 hover:bg-transparent"
                    value={draft.accountId}
                    onChange={(accountId) => onChange({ ...draft, accountId })}
                    options={accounts.map((a) => ({
                      value: a.id,
                      label: a.email,
                    }))}
                  />
                </div>
              )}
              {KINDS.filter((kind) => addressing && shown[kind]).map((kind) => (
                <div key={kind} className={LINE}>
                  <span className="w-8 shrink-0">{LABEL[kind]}</span>
                  <MailPeopleInput
                    label={LABEL[kind]}
                    autoFocus={kind === "to" && !reply && draft.to.length === 0}
                    people={draft[kind]}
                    typed={typed[kind]}
                    onPeople={(people) =>
                      onChange({ ...draft, [kind]: people })
                    }
                    onTyped={(words) =>
                      setTyped((old) => ({ ...old, [kind]: words }))
                    }
                  />
                  {kind === "to" &&
                    (["cc", "bcc"] as const)
                      .filter((copy) => !shown[copy])
                      .map((copy) => (
                        <LinkButton
                          key={copy}
                          aria-label={`Add ${LABEL[copy]}`}
                          onClick={() => setShown({ ...shown, [copy]: true })}
                        >
                          {LABEL[copy]}
                        </LinkButton>
                      ))}
                </div>
              ))}
              {!reply && (
                <input
                  type="text"
                  className={cn(
                    INLINE_FIELD_STYLE,
                    OPEN_FIELD,
                    LINE,
                    "w-full text-strong",
                  )}
                  aria-label="Subject"
                  placeholder="Subject"
                  maxLength={900}
                  value={draft.subject}
                  onChange={(e) =>
                    onChange({ ...draft, subject: e.target.value })
                  }
                />
              )}
            </div>
          )}
          <textarea
            ref={text}
            aria-label="Text"
            className={cn(
              INLINE_FIELD_STYLE,
              OPEN_FIELD,
              "field-sizing-content max-h-[60vh] min-h-40 w-full resize-none text-13 leading-relaxed",
            )}
            placeholder="Write here"
            value={draft.text}
            onChange={(e) => onChange({ ...draft, text: e.target.value })}
          />
          {(draft.files.length > 0 ||
            draft.forwarded.length > 0 ||
            uploading.length > 0) && (
            <ul aria-label="Files" className="flex flex-wrap gap-1.5">
              {draft.forwarded.map((file) => (
                <li key={`forwarded ${file.number}`} className="max-w-full">
                  <RemovableChip
                    removeLabel={`Remove ${file.name}`}
                    onRemove={() =>
                      onChange({
                        ...draft,
                        forwarded: draft.forwarded.filter((f) => f !== file),
                      })
                    }
                  >
                    {file.name}, {fileSize(file.size)}
                  </RemovableChip>
                </li>
              ))}
              {draft.files.map((file) => (
                <li key={file.id} className="max-w-full">
                  <RemovableChip
                    removeLabel={`Remove ${file.name}`}
                    onRemove={() => {
                      onChange({
                        ...draft,
                        files: draft.files.filter((f) => f !== file),
                      });
                      forget(file);
                    }}
                  >
                    {file.name}, {fileSize(file.size)}
                  </RemovableChip>
                </li>
              ))}
              {uploading.map((file) => (
                <li
                  key={file.id}
                  className="flex h-6 max-w-full items-center gap-1.5 text-12 text-muted"
                >
                  <Spinner />
                  <span className="truncate">Attaching {file.name}</span>
                </li>
              ))}
            </ul>
          )}
          {problem && (
            <p role="alert" className="text-12 wrap-anywhere text-danger">
              {problem}
            </p>
          )}
          {original && (
            <p className="text-12 text-muted">
              The mail you {reply ? "answer is quoted" : "forward is added"}{" "}
              below your text.
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <PrimaryButton
              disabled={send.isPending || uploading.length > 0}
              onClick={submit}
            >
              {send.isPending ? <Spinner /> : <Send />}
              {reply || draft.subject.trim()
                ? "Send"
                : "Send without a subject"}
            </PrimaryButton>
            <input
              ref={chooser}
              type="file"
              multiple
              hidden
              aria-label="Files to attach"
              onChange={(event) => {
                const chosen = [...(event.target.files ?? [])];
                // So that the same file can be chosen again.
                event.target.value = "";
                void attach(chosen);
              }}
            />
            <IconButton
              aria-label="Attach files"
              size="default"
              onClick={() => chooser.current?.click()}
            >
              <Paperclip />
            </IconButton>
            <QuietButton className="ml-auto" onClick={onDiscard}>
              <Trash2 />
              Discard
            </QuietButton>
          </div>
        </div>
      </Card>
    </div>
  );
}
