import {
  downloadMailAttachment,
  type MailAttachmentSchema,
  type MailMessageSchema,
  type MailPersonSchema,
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
import { format } from "date-fns";
import {
  AlertTriangle,
  Archive,
  ArrowLeft,
  Ellipsis,
  Forward,
  ImageOff,
  Inbox,
  Mail,
  Paperclip,
  Reply,
  ReplyAll,
  ShieldAlert,
  Trash2,
} from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { LinkifiedText } from "@/components/linkified-text";
import {
  Badge,
  Disc,
  EmptyState,
  IconButton,
  Notice,
  QuietButton,
  SoftButton,
} from "@/components/ui-kit";
import { errorDetail, isNotFoundError } from "@/lib/api-error";
import { client } from "@/lib/client";
import { saveFile } from "@/lib/save-file";
import { cn } from "@/lib/utils";
import { MailFrame } from "./mail-frame";
import { fileSize, initial, personName } from "./mail-text";
import { useMailPictures, useMailThread, useMarkThread } from "./use-mail";
import type { MoveTarget } from "./use-mail-actions";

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

const names = (people: MailPersonSchema[]) => people.map(personName).join(", ");

function Message({
  message,
  startsOpen,
  onRetry,
  onForward,
}: {
  message: MailMessageSchema;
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
  return (
    <article
      aria-label={`From ${sender}`}
      className="border-b border-white/[0.07] py-2 last:border-b-0"
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className={ROW_STYLE}
      >
        <Disc aria-hidden className="bg-white/10 text-normal">
          {initial(sender)}
        </Disc>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="flex min-w-0 items-center gap-2">
            <span className="truncate font-medium text-strong">{sender}</span>
            {message.draft && <Badge>Draft</Badge>}
          </span>
          {open ? (
            <span className="text-12 wrap-anywhere text-muted">
              {message.sender?.address}
              {message.to.length > 0 && ` to ${names(message.to)}`}
              {message.cc.length > 0 && `, copy to ${names(message.cc)}`}
            </span>
          ) : (
            <span className="truncate text-12 text-muted">
              {message.text.slice(0, 200) || "No text"}
            </span>
          )}
        </span>
        <time
          dateTime={message.received_at.toISOString()}
          className="shrink-0 text-12 text-muted tabular-nums"
        >
          {format(message.received_at, "d MMM HH:mm")}
        </time>
      </button>
      {open && (
        <div className="space-y-3 px-2 pt-2 pb-3">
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
            <Notice
              icon={<ImageOff />}
              actions={
                <>
                  <SoftButton onClick={() => setAsked(true)}>
                    Show pictures
                  </SoftButton>
                  {!always && (
                    <SoftButton onClick={() => setAlways(true)}>
                      Always show
                    </SoftButton>
                  )}
                </>
              }
            >
              Pictures from the web are left out. Fetching them tells the sender
              that you opened this.
            </Notice>
          )}
          {message.html !== null ? (
            <MailFrame message={message} remotePictures={pictures} />
          ) : (
            message.text && (
              <p className="text-13 leading-relaxed wrap-anywhere whitespace-pre-wrap text-normal">
                <LinkifiedText text={message.text} />
              </p>
            )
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
            <QuietButton onClick={onForward}>
              <Forward />
              Forward
            </QuietButton>
          )}
        </div>
      )}
    </article>
  );
}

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
  return thread.messages.map((message, i) => (
    <Message
      key={message.id}
      message={message}
      startsOpen={i === thread.messages.length - 1 || open.has(message.id)}
      onRetry={onRetry}
      onForward={
        message === last || message.draft || message.missing
          ? null
          : () => onForward(message)
      }
    />
  ));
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
    <div className="ml-auto flex items-center gap-1">
      {inbox && (
        <IconButton aria-label="Archive" onClick={() => onMove("archive")}>
          <Archive />
        </IconButton>
      )}
      {(!allInTrash || thread.roles.length === 0) && (
        <IconButton aria-label="Delete" onClick={() => onMove("trash")}>
          <Trash2 />
        </IconButton>
      )}
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <IconButton aria-label="More">
            <Ellipsis />
          </IconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onClick={onUnread}>
            <Mail />
            Mark as unread
          </DropdownMenuItem>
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
    </div>
  );
}

/** A conversation, oldest first. Opening it marks it as read, here and at Gmail or iCloud. */
export function MailThread({
  id,
  onBack,
  onMove,
  onReply,
  onForward,
  composer,
}: {
  id: string;
  onBack: () => void;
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
    marked.current = id;
    mark({ path: { thread_id: id }, body: { unread: false } });
  }, [id, unread, mark]);

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col px-4 py-3">
      <div className="flex min-h-8 items-center gap-2">
        <QuietButton className="@3xl:hidden" onClick={onBack}>
          <ArrowLeft />
          All mail
        </QuietButton>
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
      </div>
      {thread ? (
        <>
          <h2 className="px-2 pb-2 type-title wrap-anywhere text-strong">
            {thread.subject || "No subject"}
          </h2>
          <Conversation
            key={thread.id}
            thread={thread}
            onRetry={() => void refetch()}
            onForward={(message) => onForward(thread, message)}
          />
          {composer ||
            (last && (
              <div className="flex flex-wrap gap-2 px-2 pt-3">
                <SoftButton onClick={() => onReply(thread, false)}>
                  <Reply />
                  Reply
                </SoftButton>
                {last.reply_all_cc.length > 0 && (
                  <SoftButton onClick={() => onReply(thread, true)}>
                    <ReplyAll />
                    Reply all
                  </SoftButton>
                )}
                {!last.missing && (
                  <SoftButton onClick={() => onForward(thread, last)}>
                    <Forward />
                    Forward
                  </SoftButton>
                )}
              </div>
            ))}
        </>
      ) : error ? (
        <EmptyState
          className="mt-4"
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
          className={cn("flex justify-center py-16")}
          role="status"
          aria-label="Opening the mail"
        >
          <Spinner className="size-5 text-muted" />
        </div>
      )}
    </div>
  );
}
