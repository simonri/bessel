import {
  downloadMailAttachment,
  type MailAttachmentSchema,
  type MailMessageSchema,
  type MailThreadDetailSchema,
} from "@bessel/client";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@bessel/ui/components/dropdown-menu";
import { Spinner } from "@bessel/ui/components/spinner";
import { ROW_STYLE } from "@bessel/ui/lib/control-style";
import { format, isToday } from "date-fns";
import {
  AlertTriangle,
  Archive,
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Ellipsis,
  Forward,
  Inbox,
  Mail,
  Paperclip,
  Reply,
  ReplyAll,
  ShieldAlert,
  Trash2,
} from "lucide-react";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { LinkifiedText } from "@/components/linkified-text";
import {
  Badge,
  Disc,
  EmptyState,
  IconButton,
  LinkButton,
  Notice,
  QuietButton,
  SoftButton,
} from "@/components/ui-kit";
import { errorDetail, isNotFoundError } from "@/lib/api-error";
import { client } from "@/lib/client";
import { saveFile } from "@/lib/save-file";
import { cn } from "@/lib/utils";
import { MailFrame } from "./mail-frame";
import { htmlWithoutQuote, textWithoutQuote } from "./mail-quote";
import { MAIL_BAR } from "./mail-row";
import { fileSize, initial, peopleNamed, personName } from "./mail-text";
import {
  useMailAccounts,
  useMailPictures,
  useMailThread,
  useMarkThread,
} from "./use-mail";
import type { MoveTarget } from "./use-mail-actions";

/** Everything under a sender's name starts where the name does; a phone has no room for that. */
const GUTTER = "px-4 @3xl:pl-15";

function Attachment({
  messageId,
  file,
}: {
  messageId: string;
  file: MailAttachmentSchema;
}) {
  const [busy, setBusy] = useState(false);
  const download = async () => {
    setBusy(true);
    try {
      const { data } = await downloadMailAttachment({
        client,
        path: { message_id: messageId, number: file.number },
        parseAs: "blob",
        throwOnError: true,
      });
      saveFile(data as Blob, file.name);
    } catch (error) {
      toast.error(errorDetail(error, `Couldn't download ${file.name}`));
    } finally {
      setBusy(false);
    }
  };
  return (
    <SoftButton
      wraps
      disabled={busy}
      title={`Download ${file.name}`}
      onClick={download}
    >
      {busy ? <Spinner /> : <Paperclip className="shrink-0" />}
      <span className="min-w-0">
        {file.name}{" "}
        <span className="text-muted tabular-nums">{fileSize(file.size)}</span>
      </span>
    </SoftButton>
  );
}

function Message({
  message,
  inConversation,
  startsOpen,
  onRetry,
  onForward,
}: {
  message: MailMessageSchema;
  inConversation: boolean;
  startsOpen: boolean;
  onRetry: () => void;
  /** For those before the last, which has its button under the conversation. */
  onForward: (() => void) | null;
}) {
  const [open, setOpen] = useState(startsOpen);
  const { always, setAlways } = useMailPictures();
  const [asked, setAsked] = useState(false);
  const pictures = asked || (always && !message.junk);
  const sender = message.sender ? personName(message.sender) : "No sender";
  const files = message.attachments.filter((a) => a.content_id === null);
  const [quote, setQuote] = useState(false);
  // On its own a quote may be the only place where it can be read.
  const own = useMemo(
    () =>
      inConversation && open
        ? message.html !== null
          ? htmlWithoutQuote(message.html)
          : textWithoutQuote(message.text)
        : null,
    [inConversation, open, message.html, message.text],
  );
  const { data } = useMailAccounts();
  const mine = new Set(data?.accounts.map((a) => a.email.toLowerCase()));
  return (
    <article
      aria-label={`From ${sender}`}
      className="border-b border-white/[0.07]"
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className={cn(ROW_STYLE, "rounded-none px-4 py-3")}
      >
        <Disc aria-hidden className="bg-white/10 text-normal">
          {initial(sender)}
        </Disc>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="flex min-w-0 items-baseline gap-2">
            <span className="truncate font-semibold text-strong">{sender}</span>
            {message.draft && <Badge>Draft</Badge>}
            {open && message.sender?.name && (
              <span className="min-w-0 truncate text-12 text-muted">
                {message.sender.address}
              </span>
            )}
          </span>
          {open ? (
            <span className="text-12 wrap-anywhere text-muted">
              to {peopleNamed(message.to, mine) || "no one"}
              {message.cc.length > 0 &&
                `, copy to ${peopleNamed(message.cc, mine)}`}
            </span>
          ) : (
            <span className="truncate text-12 text-muted">
              {message.text.slice(0, 200) || "No text"}
            </span>
          )}
        </span>
        <time
          dateTime={message.received_at.toISOString()}
          className="shrink-0 self-start text-12 leading-5 text-muted tabular-nums"
        >
          {format(
            message.received_at,
            isToday(message.received_at) ? "HH:mm" : "d MMM HH:mm",
          )}
        </time>
      </button>
      {open && (
        <div className={cn(GUTTER, "max-w-4xl space-y-4 pt-1 pb-6")}>
          {message.missing && (
            <Notice
              tone="warning"
              icon={<AlertTriangle />}
              actions={<SoftButton onClick={onRetry}>Try again</SoftButton>}
            >
              {message.missing}
            </Notice>
          )}
          {message.has_remote_pictures && !pictures && (
            <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-12 text-muted">
              Pictures are left out: fetching them tells the sender you opened
              this.
              <LinkButton onClick={() => setAsked(true)}>
                Show pictures
              </LinkButton>
              {!always && (
                <LinkButton onClick={() => setAlways(true)}>
                  Always show
                </LinkButton>
              )}
            </p>
          )}
          {message.html !== null ? (
            <MailFrame
              message={message}
              html={(!quote && own) || message.html}
              remotePictures={pictures}
            />
          ) : (
            message.text && (
              <p className="text-13 leading-relaxed wrap-anywhere whitespace-pre-wrap text-normal">
                <LinkifiedText text={(!quote && own) || message.text} />
              </p>
            )
          )}
          {own && (
            <IconButton
              size="xs"
              aria-expanded={quote}
              aria-label={
                quote ? "Hide the quoted mail" : "Show the quoted mail"
              }
              className="bg-white/[0.06]"
              onClick={() => setQuote(!quote)}
            >
              <Ellipsis />
            </IconButton>
          )}
          {files.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {files.map((file) => (
                <Attachment
                  key={file.number}
                  messageId={message.id}
                  file={file}
                />
              ))}
            </div>
          )}
          {onForward && (
            <QuietButton className="-ml-2.5" onClick={onForward}>
              <Forward />
              Forward
            </QuietButton>
          )}
        </div>
      )}
    </article>
  );
}

/** Fewer than this aren't worth a press to see. */
const MIN_FOLDED = 3;

function Conversation({
  thread,
  onRetry,
  onForward,
}: {
  thread: MailThreadDetailSchema;
  onRetry: () => void;
  onForward: (message: MailMessageSchema) => void;
}) {
  const last = answerable(thread);
  // What was unread when it was opened stays open, though it is marked as read at once.
  const [open] = useState(
    () => new Set(thread.messages.filter((m) => m.unread).map((m) => m.id)),
  );
  const startsOpen = (message: MailMessageSchema) =>
    message === thread.messages.at(-1) || open.has(message.id);
  const [whole, setWhole] = useState(false);
  const read = thread.messages.findIndex(startsOpen);
  // The first says what it is about, and the one before the last what it answers.
  const folded = whole || read < MIN_FOLDED + 2 ? 0 : read - 2;
  const shown = (message: MailMessageSchema) => (
    <Message
      key={message.id}
      message={message}
      inConversation={thread.messages.length > 1}
      startsOpen={startsOpen(message)}
      onRetry={onRetry}
      onForward={
        message === last || message.draft || message.missing
          ? null
          : () => onForward(message)
      }
    />
  );
  if (folded === 0) return thread.messages.map(shown);
  return (
    <>
      {shown(thread.messages[0])}
      <div className={cn(GUTTER, "border-b border-white/[0.07] py-1")}>
        <LinkButton onClick={() => setWhole(true)}>
          Show {folded} earlier mails
        </LinkButton>
      </div>
      {thread.messages.slice(folded + 1).map(shown)}
    </>
  );
}

/** The mail an answer is to: the last one that was sent. */
export const answerable = (thread: MailThreadDetailSchema | undefined) =>
  thread?.messages.filter((m) => !m.draft && !m.junk).at(-1);

function Toolbar({
  thread,
  onMove,
  onUnread,
}: {
  thread: MailThreadDetailSchema;
  onMove: (to: MoveTarget) => void;
  onUnread: () => void;
}) {
  const inbox = thread.roles.includes("inbox");
  const junk = thread.roles.includes("junk");
  const allInTrash = thread.roles.every((r) => r === "trash");
  return (
    <>
      {inbox && (
        <IconButton
          size="default"
          aria-label="Archive"
          onClick={() => onMove("archive")}
        >
          <Archive />
        </IconButton>
      )}
      {(!allInTrash || thread.roles.length === 0) && (
        <IconButton
          size="default"
          aria-label="Delete"
          onClick={() => onMove("trash")}
        >
          <Trash2 />
        </IconButton>
      )}
      <IconButton size="default" aria-label="Mark as unread" onClick={onUnread}>
        <Mail />
      </IconButton>
      {(!inbox || (!junk && !allInTrash)) && (
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <IconButton size="default" aria-label="More">
              <Ellipsis />
            </IconButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            {!inbox && (
              <DropdownMenuItem onClick={() => onMove("inbox")}>
                <Inbox />
                {junk ? "Not spam" : "Move to inbox"}
              </DropdownMenuItem>
            )}
            {!junk && !allInTrash && (
              <DropdownMenuItem onClick={() => onMove("junk")}>
                <ShieldAlert />
                Mark as spam
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </>
  );
}

/** One only passed on the way to another hasn't been read. */
const READ_AFTER_MS = 800;

/** A conversation, oldest first. Looking at it marks it as read, here and at Gmail or iCloud. */
export function MailThread({
  id,
  split,
  onBack,
  onNewer,
  onOlder,
  onMove,
  onReply,
  onForward,
  composer,
}: {
  id: string;
  /** The list is beside it when there is room, and leads back and on by itself. */
  split: boolean;
  onBack: () => void;
  /** The mail before and after it in the list. */
  onNewer: (() => void) | null;
  onOlder: (() => void) | null;
  onMove: (to: MoveTarget) => void;
  onReply: (thread: MailThreadDetailSchema, all: boolean) => void;
  onForward: (
    thread: MailThreadDetailSchema,
    message: MailMessageSchema,
  ) => void;
  /** The answer being written, in place of the buttons that start one. */
  composer: ReactNode;
}) {
  const { data: thread, error, refetch, isFetching } = useMailThread(id);
  const { mutate: mark } = useMarkThread();
  const marked = useRef<string | null>(null);
  const last = answerable(thread);
  const unread = thread?.messages.some((m) => m.unread) ?? false;
  useEffect(() => {
    if (!unread || marked.current === id) return;
    const timer = setTimeout(() => {
      marked.current = id;
      mark({ path: { thread_id: id }, body: { unread: false } });
    }, READ_AFTER_MS);
    return () => clearTimeout(timer);
  }, [id, unread, mark]);

  return (
    <div className="pb-6">
      <div className={cn(MAIL_BAR, "sticky top-0 z-10 gap-1 bg-surface px-2")}>
        <IconButton
          className={cn("mr-2 @3xl:mr-3", split && "@3xl/pane:hidden")}
          aria-label="Back to the list"
          size="default"
          onClick={onBack}
        >
          <ArrowLeft />
        </IconButton>
        {thread && (
          <Toolbar
            thread={thread}
            onMove={onMove}
            onUnread={() => {
              mark({ path: { thread_id: id }, body: { unread: true } });
              onBack();
            }}
          />
        )}
        <span className={cn("ml-auto flex gap-1", split && "@3xl/pane:hidden")}>
          <IconButton
            aria-label="Newer mail"
            size="default"
            disabled={onNewer === null}
            onClick={() => onNewer?.()}
          >
            <ChevronLeft />
          </IconButton>
          <IconButton
            aria-label="Older mail"
            size="default"
            disabled={onOlder === null}
            onClick={() => onOlder?.()}
          >
            <ChevronRight />
          </IconButton>
        </span>
      </div>
      {thread ? (
        <>
          <h2
            className={cn(
              GUTTER,
              "pt-4 pb-1 type-title wrap-anywhere text-strong",
            )}
          >
            {thread.subject || "No subject"}
          </h2>
          <Conversation
            key={thread.id}
            thread={thread}
            onRetry={() => void refetch()}
            onForward={(message) => onForward(thread, message)}
          />
          {composer ? (
            <div className={cn(GUTTER, "max-w-4xl pt-4")}>{composer}</div>
          ) : (
            last && (
              <div className={cn(GUTTER, "flex flex-wrap gap-2 pt-4")}>
                <SoftButton
                  size="default"
                  onClick={() => onReply(thread, false)}
                >
                  <Reply />
                  Reply
                </SoftButton>
                {last.reply_all_cc.length > 0 && (
                  <SoftButton
                    size="default"
                    onClick={() => onReply(thread, true)}
                  >
                    <ReplyAll />
                    Reply all
                  </SoftButton>
                )}
                {!last.missing && (
                  <SoftButton
                    size="default"
                    onClick={() => onForward(thread, last)}
                  >
                    <Forward />
                    Forward
                  </SoftButton>
                )}
              </div>
            )
          )}
        </>
      ) : error ? (
        <EmptyState
          className="m-4"
          title={
            isNotFoundError(error)
              ? "This mail is no longer in the mailbox"
              : "Couldn't open the mail"
          }
        >
          {!isNotFoundError(error) && (
            <SoftButton disabled={isFetching} onClick={() => void refetch()}>
              Try again
            </SoftButton>
          )}
        </EmptyState>
      ) : (
        <div
          className="flex justify-center py-16"
          role="status"
          aria-label="Opening the mail"
        >
          <Spinner className="size-5 text-muted" />
        </div>
      )}
    </div>
  );
}
