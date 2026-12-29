import {
  getMailThreadQueryKey,
  type MailAccountSchema,
  type MailMessageSchema,
  type MailThreadDetailSchema,
  type MailThreadSchema,
} from "@bessel/client";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@bessel/ui/components/dropdown-menu";
import { Spinner } from "@bessel/ui/components/spinner";
import { ROW_PICKED, ROW_STYLE } from "@bessel/ui/lib/control-style";
import { useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  Mail,
  Paperclip,
  PenLine,
  Settings2,
  Star,
} from "lucide-react";
import { type KeyboardEvent, type UIEvent, useRef, useState } from "react";
import { toast } from "sonner";
import {
  Chip,
  EmptyState,
  IconButton,
  LinkButton,
  Notice,
  OptionSelect,
  PrimaryButton,
  SearchInput,
  SoftButton,
} from "@/components/ui-kit";
import { client } from "@/lib/client";
import { cn } from "@/lib/utils";
import { MailComposer } from "./mail-composer";
import { MailConnectDialog } from "./mail-connect-dialog";
import {
  hasWords,
  type MailDraft,
  newDraft,
  useMailDrafts,
} from "./mail-drafts";
import { OutgoingMail, StartedMail } from "./mail-outgoing";
import { forwardSubject, mailDate, threadPeople } from "./mail-text";
import { answerable, MailThread } from "./mail-thread";
import {
  type MailView,
  mergeThreads,
  useFolderOptions,
  useMailAccounts,
  useMailPictures,
  useMailThreads,
  useOlderMail,
  useProviderSearch,
  useWatchMail,
} from "./use-mail";
import {
  type MoveTarget,
  useMoveThread,
  useMovingThreads,
} from "./use-mail-actions";

const INBOX: MailView = {
  role: "inbox",
  folderId: null,
  accountId: null,
  unread: false,
};
const NEAR_THE_END_PX = 600;

function ThreadRow({
  thread,
  picked,
  onOpen,
}: {
  thread: MailThreadSchema;
  picked: boolean;
  onOpen: () => void;
}) {
  return (
    <li>
      <button
        type="button"
        aria-current={picked || undefined}
        onClick={onOpen}
        className={cn(ROW_STYLE, "gap-2 py-2", picked && ROW_PICKED)}
      >
        <span
          className={cn(
            "size-2 shrink-0 rounded-full",
            thread.unread && "bg-primary-500",
          )}
        >
          {thread.unread && <span className="sr-only">Unread</span>}
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex min-w-0 items-center gap-2">
            <span
              className={cn(
                "min-w-0 truncate",
                thread.unread && "font-semibold text-strong",
              )}
            >
              {threadPeople(thread)}
            </span>
            {thread.message_count > 1 && (
              <span className="shrink-0 text-11 text-muted tabular-nums">
                {thread.message_count}
              </span>
            )}
            <span className="ml-auto flex shrink-0 items-center gap-1.5 text-11 text-muted tabular-nums [&_svg]:size-3">
              {thread.flagged && <Star aria-label="Flagged" />}
              {thread.has_attachments && (
                <Paperclip aria-label="Has attachments" />
              )}
              {mailDate(thread.last_at)}
            </span>
          </span>
          <span
            className={cn(
              "truncate text-12",
              thread.unread ? "text-normal" : "text-soft",
            )}
          >
            {thread.subject || "No subject"}
          </span>
          {thread.snippet && (
            <span className="truncate text-12 text-muted">
              {thread.snippet}
            </span>
          )}
        </span>
      </button>
    </li>
  );
}

/** What the user has to know or do about an account. Nothing when all is well. */
function AccountNotices({
  accounts,
  onReconnect,
}: {
  accounts: MailAccountSchema[];
  onReconnect: (email: string) => void;
}) {
  return accounts.map((account) =>
    account.needs_reconnect ? (
      <Notice
        key={account.id}
        flush
        tone="warning"
        icon={<AlertTriangle />}
        actions={
          <SoftButton onClick={() => onReconnect(account.email)}>
            Connect again
          </SoftButton>
        }
      >
        {account.email} gets no new mail: {account.error ?? "it was signed out"}
        . What is here stays.
      </Notice>
    ) : account.error ? (
      <Notice key={account.id} flush tone="warning" icon={<AlertTriangle />}>
        No new mail from {account.email}: {account.error}. Bessel keeps trying.
      </Notice>
    ) : account.fetching ? (
      <Notice key={account.id} flush icon={<Spinner />}>
        Fetching the last year of {account.email}.{" "}
        <span className="tabular-nums">
          {account.message_count.toLocaleString("en")}
        </span>{" "}
        so far, newest first.
      </Notice>
    ) : null,
  );
}

/** Up and down move between the mails, as in other mail apps. */
function moveWithArrows(event: KeyboardEvent<HTMLElement>) {
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
  const rows = [...event.currentTarget.querySelectorAll("button")];
  const at = rows.indexOf(document.activeElement as HTMLButtonElement);
  const next = rows[at + (event.key === "ArrowDown" ? 1 : -1)];
  if (at < 0 || !next) return;
  event.preventDefault();
  next.focus();
}

function ThreadList({
  view,
  fetching,
  words,
  selected,
  onOpen,
}: {
  view: MailView;
  /** The last year is still coming in, so the end of the list isn't the end yet. */
  fetching: boolean;
  words: string;
  selected: string | null;
  onOpen: (id: string) => void;
}) {
  const searching = words.trim() !== "";
  const list = useMailThreads(view, words);
  const provider = useProviderSearch(words);
  const older = useOlderMail();
  const here = list.data?.pages.flatMap((page) => page.threads) ?? [];
  const moving = useMovingThreads();
  const threads = (
    searching ? mergeThreads(here, provider.threads) : here
  ).filter((t) => !moving.has(t.id));
  const looking = searching && provider.searching;
  const exhausted = older.data?.more === false && older.data.added === 0;

  const onScroll = ({ currentTarget: box }: UIEvent<HTMLElement>) => {
    const left = box.scrollHeight - box.scrollTop - box.clientHeight;
    if (left < NEAR_THE_END_PX && list.hasNextPage && !list.isFetchingNextPage)
      void list.fetchNextPage();
  };

  return (
    <div
      className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-3"
      onScroll={onScroll}
      onKeyDown={moveWithArrows}
    >
      {looking && (
        <p role="status" className="px-2 py-1.5 text-12 text-muted">
          Looking through the texts at Gmail and iCloud…
        </p>
      )}
      {searching && provider.failed.length > 0 && (
        <p className="px-2 py-1.5 text-12 text-warning">
          Couldn&rsquo;t look through {provider.failed.join(" and ")}. This is
          what Bessel has.
        </p>
      )}
      <ul aria-label="Mail">
        {threads.map((thread) => (
          <ThreadRow
            key={thread.id}
            thread={thread}
            picked={thread.id === selected}
            onOpen={() => onOpen(thread.id)}
          />
        ))}
      </ul>
      {list.isError ? (
        <EmptyState className="mx-1 mt-2" title="Couldn't load the mail">
          <SoftButton onClick={() => void list.refetch()}>Try again</SoftButton>
        </EmptyState>
      ) : list.isPending ? (
        <div
          role="status"
          aria-label="Loading"
          className="flex justify-center py-8"
        >
          <Spinner className="size-5 text-muted" />
        </div>
      ) : (
        threads.length === 0 &&
        !looking && (
          <p className="px-2 py-8 text-center text-12 text-muted">
            {searching
              ? "No mail with those words"
              : view.unread
                ? "Nothing unread"
                : "Nothing here"}
          </p>
        )
      )}
      {!searching && !view.unread && !fetching && list.isSuccess && (
        <div className="flex justify-center pt-2">
          {list.hasNextPage ? (
            <LinkButton
              disabled={list.isFetchingNextPage}
              onClick={() => void list.fetchNextPage()}
            >
              Show more
            </LinkButton>
          ) : exhausted ? (
            <p className="text-12 text-muted">That&rsquo;s everything</p>
          ) : (
            <LinkButton
              disabled={older.isPending}
              onClick={() =>
                older.mutate({
                  body: {
                    role: view.role,
                    folder_id: view.folderId,
                    account_id: view.accountId,
                  },
                })
              }
            >
              {older.isPending ? "Fetching…" : "Fetch older mail"}
            </LinkButton>
          )}
        </div>
      )}
    </div>
  );
}

function MailSettings({ onConnect }: { onConnect: () => void }) {
  const { always, setAlways } = useMailPictures();
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <IconButton aria-label="Mail settings" size="default">
          <Settings2 />
        </IconButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuCheckboxItem checked={always} onCheckedChange={setAlways}>
          Always show pictures from the web
        </DropdownMenuCheckboxItem>
        <DropdownMenuItem onClick={onConnect}>
          Connect another account
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function Mailbox({
  accounts,
  onConnect,
}: {
  accounts: MailAccountSchema[];
  onConnect: (email?: string) => void;
}) {
  const [view, setView] = useState(INBOX);
  const [words, setWords] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [writing, setWriting] = useState<string | null>(null);
  const { drafts, save, update, remove } = useMailDrafts();
  const draft = drafts.find((d) => d.id === writing);
  const move = useMoveThread();
  const queryClient = useQueryClient();
  const box = useRef<HTMLDivElement>(null);
  const folders = useFolderOptions(accounts);
  const folder = view.folderId
    ? `folder:${view.folderId}`
    : `role:${view.role}`;
  // A folder that was removed elsewhere shows the inbox.
  const current = folders.some((f) => f.value === folder) ? view : INBOX;
  const openFolder = (value: string) => {
    const [kind, id] = value.split(":");
    setWords("");
    open(null);
    setView({
      ...INBOX,
      role: kind === "role" ? (id as MailView["role"]) : null,
      folderId: kind === "folder" ? id : null,
      accountId: kind === "folder" ? null : view.accountId,
    });
  };

  /** Leaves what is open. An answer that was only started, without a word, isn't kept. */
  const open = (threadId: string | null) => {
    if (draft && !hasWords(draft)) remove(draft.id);
    const kept = threadId && drafts.find((d) => d.threadId === threadId);
    setWriting(kept ? kept.id : null);
    setSelected(threadId);
  };
  const write = (next: MailDraft) => {
    if (draft && draft.id !== next.id && !hasWords(draft)) remove(draft.id);
    save(next);
    setSelected(next.threadId);
    setWriting(next.id);
  };
  const writeNew = () => {
    const from =
      accounts.find((a) => a.id === current.accountId) ??
      accounts.find((a) => !a.needs_reconnect) ??
      accounts[0];
    write(newDraft(from.id));
  };
  const reply = (thread: MailThreadDetailSchema, all: boolean) => {
    const last = answerable(thread);
    if (!last) return;
    write(
      newDraft(thread.account_id, {
        threadId: thread.id,
        answers: last.id,
        to: last.reply_to,
        cc: all ? last.reply_all_cc : [],
        subject: thread.subject,
      }),
    );
  };
  const forward = (
    thread: MailThreadDetailSchema,
    message: MailMessageSchema,
  ) =>
    write(
      newDraft(thread.account_id, {
        threadId: thread.id,
        forwards: message.id,
        // Pictures in the text come along with it.
        forwarded: message.attachments.filter((a) => a.content_id === null),
        subject: forwardSubject(thread.subject),
      }),
    );
  const moveSelected = (to: MoveTarget) => {
    if (!selected) return;
    move(selected, to);
    // Not on to the next one: opening it would mark it as read.
    open(null);
    box.current?.focus();
  };
  const discard = (gone: MailDraft) => {
    remove(gone.id);
    setWriting(null);
    if (hasWords(gone))
      toast("Discarded", {
        duration: 10_000,
        action: { label: "Undo", onClick: () => write(gone) },
      });
  };
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const target = event.target as HTMLElement;
    if (
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      // Menus and dialogs opened from here lie elsewhere on the page.
      !box.current?.contains(target) ||
      target.closest("input, textarea, select, [contenteditable=true]")
    )
      return;
    const thread = selected
      ? queryClient.getQueryData<MailThreadDetailSchema>(
          getMailThreadQueryKey({ client, path: { thread_id: selected } }),
        )
      : undefined;
    if (event.key === "c") writeNew();
    else if (!thread) return;
    else if (event.key === "e") {
      if (!thread.roles.includes("inbox")) return;
      moveSelected("archive");
    } else if (event.key === "#") moveSelected("trash");
    else if ((event.key === "r" || event.key === "a") && !draft)
      reply(thread, event.key === "a");
    else if (event.key === "f" && !draft) {
      const last = answerable(thread);
      if (!last || last.missing) return;
      forward(thread, last);
    } else return;
    event.preventDefault();
  };
  const composer = draft && (
    <MailComposer
      key={draft.id}
      draft={draft}
      accounts={accounts}
      onChange={save}
      onLater={(change) => update(draft.id, change)}
      onClose={() => {
        if (!hasWords(draft)) remove(draft.id);
        setWriting(null);
      }}
      onDiscard={() => discard(draft)}
      onSent={() => {
        remove(draft.id);
        setWriting((now) => (now === draft.id ? null : now));
      }}
    />
  );
  const reading = selected !== null || draft !== undefined;

  return (
    // Each shortcut has a button too.
    <div
      ref={box}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      className="flex h-full min-h-0 min-w-0 flex-1 flex-col outline-none"
    >
      <OutgoingMail onEdit={write} />
      <div className="@container flex min-h-0 flex-1">
        <aside
          className={cn(
            "flex w-80 shrink-0 flex-col border-r border-white/[0.07] bg-white/[0.03] @max-3xl:w-full @max-3xl:border-r-0 @5xl:w-96",
            reading && "@max-3xl:hidden",
          )}
        >
          <AccountNotices accounts={accounts} onReconnect={onConnect} />
          <StartedMail
            drafts={drafts.filter((d) => d.id !== writing && hasWords(d))}
            onOpen={write}
          />
          <div className="flex shrink-0 items-center gap-1.5 p-2.5 pb-1.5">
            <OptionSelect
              aria-label="Folder"
              className="min-w-0 flex-1"
              value={current === view ? folder : "role:inbox"}
              onChange={openFolder}
              options={folders}
            />
            <IconButton aria-label="New mail" size="default" onClick={writeNew}>
              <PenLine />
            </IconButton>
            <MailSettings onConnect={() => onConnect()} />
          </div>
          <SearchInput
            className="mx-2.5 mb-1.5 shrink-0"
            placeholder="Search all mail…"
            aria-label="Search all mail"
            value={words}
            onChange={(e) => setWords(e.target.value)}
          />
          {!words.trim() && (
            <fieldset
              aria-label="Filter mail"
              className="flex shrink-0 flex-wrap gap-1 px-2.5 pb-2"
            >
              <Chip
                pressed={current.unread}
                onClick={() => setView({ ...current, unread: !current.unread })}
              >
                Unread
              </Chip>
              {accounts.length > 1 &&
                current.folderId === null &&
                accounts.map((account) => (
                  <Chip
                    key={account.id}
                    pressed={current.accountId === account.id}
                    onClick={() =>
                      setView({
                        ...current,
                        accountId:
                          current.accountId === account.id ? null : account.id,
                      })
                    }
                  >
                    <span className="truncate">{account.email}</span>
                  </Chip>
                ))}
            </fieldset>
          )}
          <ThreadList
            key={`${folder} ${current.accountId}`}
            view={current}
            fetching={accounts.some((a) => a.fetching)}
            words={words}
            selected={selected}
            onOpen={open}
          />
        </aside>
        <section
          aria-label="Reading"
          className={cn(
            "min-w-0 flex-1 overflow-y-auto",
            !reading && "@max-3xl:hidden",
          )}
        >
          {selected ? (
            <MailThread
              key={selected}
              id={selected}
              onBack={() => open(null)}
              onMove={moveSelected}
              onReply={reply}
              onForward={forward}
              composer={composer}
            />
          ) : composer ? (
            <div className="mx-auto max-w-3xl px-4 pb-3">{composer}</div>
          ) : (
            <p className="flex h-full items-center justify-center text-13 text-muted">
              Choose a mail to read it here
            </p>
          )}
        </section>
      </div>
    </div>
  );
}

/** Gmail and iCloud Mail in one place. */
export function MailPage() {
  const { data, isError, refetch } = useMailAccounts();
  const accounts = data?.accounts;
  useWatchMail(accounts);
  const [connecting, setConnecting] = useState<{ email?: string } | null>(null);

  return (
    <>
      {accounts && accounts.length > 0 ? (
        <Mailbox
          accounts={accounts}
          onConnect={(email) => setConnecting({ email })}
        />
      ) : (
        <div className="p-4 md:p-6">
          {accounts ? (
            <EmptyState icon={<Mail />} title="Your mail in one place">
              <p>
                Bessel keeps an encrypted copy of the last year and follows what
                you do in your other mail apps. What you delete goes to their
                trash, and nothing is sent unless you press Send.
              </p>
              <PrimaryButton className="mt-3" onClick={() => setConnecting({})}>
                Connect your mail
              </PrimaryButton>
            </EmptyState>
          ) : isError ? (
            <EmptyState title="Couldn't load the mail">
              <SoftButton onClick={() => void refetch()}>Try again</SoftButton>
            </EmptyState>
          ) : (
            <div
              role="status"
              aria-label="Loading"
              className="flex justify-center py-16"
            >
              <Spinner className="size-5 text-muted" />
            </div>
          )}
        </div>
      )}
      <MailConnectDialog
        open={connecting !== null}
        address={connecting?.email}
        onOpenChange={(open) => !open && setConnecting(null)}
      />
    </>
  );
}
