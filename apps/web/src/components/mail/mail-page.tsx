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
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@bessel/ui/components/dropdown-menu";
import { Spinner } from "@bessel/ui/components/spinner";
import { useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  Archive,
  ChevronDown,
  Mail,
  Paperclip,
  PenLine,
  Star,
  Trash2,
} from "lucide-react";
import {
  type KeyboardEvent,
  type ReactNode,
  type UIEvent,
  useEffect,
  useRef,
  useState,
} from "react";
import { toast } from "sonner";
import {
  EmptyState,
  IconButton,
  LinkButton,
  Notice,
  PrimaryButton,
  QuietButton,
  SearchInput,
  Segmented,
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
import { MailRow } from "./mail-row";
import { MailSettingsItems } from "./mail-settings";
import { MailSidebar } from "./mail-sidebar";
import { forwardSubject, mailDate, threadPeople } from "./mail-text";
import { answerable, MailThread } from "./mail-thread";
import {
  type MailView,
  mergeThreads,
  useFolderOptions,
  useMailAccounts,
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
  only: "all",
};
/** Up and down, and the same two letters as in other mail apps. */
const STEPS: Record<string, number> = {
  ArrowDown: 1,
  j: 1,
  ArrowUp: -1,
  k: -1,
};
const FILTERS = [
  { value: "all", label: "All" },
  { value: "unread", label: "Unread" },
  {
    value: "people",
    label: "People",
    title: "Without newsletters, receipts and the like",
  },
] as const;
const NOTHING = {
  all: "Nothing here",
  unread: "Nothing unread",
  people: "Nothing from people",
};
const NEAR_THE_END_PX = 600;

function ThreadRow({
  thread,
  onOpen,
  onMove,
}: {
  thread: MailThreadSchema;
  onOpen: () => void;
  onMove: { archive: (() => void) | null; trash: (() => void) | null };
}) {
  return (
    <MailRow
      id={thread.id}
      strong={thread.unread}
      onOpen={onOpen}
      who={
        <>
          {thread.unread && <span className="sr-only">Unread</span>}
          <span className="truncate">{threadPeople(thread)}</span>
          {thread.message_count > 1 && (
            <span className="shrink-0 text-12 font-normal text-muted tabular-nums">
              {thread.message_count}
            </span>
          )}
        </>
      }
      subject={thread.subject || "No subject"}
      rest={thread.snippet}
      marks={
        <>
          {thread.flagged && <Star aria-label="Flagged" />}
          {thread.has_attachments && <Paperclip aria-label="Has attachments" />}
        </>
      }
      when={mailDate(thread.last_at)}
      actions={
        (onMove.archive || onMove.trash) && (
          <>
            {onMove.archive && (
              <IconButton
                tabIndex={-1}
                aria-label="Archive"
                onClick={onMove.archive}
              >
                <Archive />
              </IconButton>
            )}
            {onMove.trash && (
              <IconButton
                tabIndex={-1}
                aria-label="Delete"
                onClick={onMove.trash}
              >
                <Trash2 />
              </IconButton>
            )}
          </>
        )
      }
    />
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

function ThreadList({
  view,
  fetching,
  words,
  onOpen,
  onMove,
  started,
}: {
  view: MailView;
  /** The last year is still coming in, so the end of the list isn't the end yet. */
  fetching: boolean;
  words: string;
  onOpen: (id: string) => void;
  onMove: (id: string, to: MoveTarget) => void;
  /** What the user has begun to write, before everything that came. */
  started: ReactNode;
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
      className="min-h-0 flex-1 overflow-y-auto border-t border-white/[0.07] pb-3"
      onScroll={onScroll}
    >
      {looking && (
        <p
          role="status"
          className="border-b border-white/[0.07] px-4 py-2 text-12 text-muted"
        >
          Looking through the texts at Gmail and iCloud…
        </p>
      )}
      {searching && provider.failed.length > 0 && (
        <p className="border-b border-white/[0.07] px-4 py-2 text-12 text-warning">
          Couldn&rsquo;t look through {provider.failed.join(" and ")}. This is
          what Bessel has.
        </p>
      )}
      <ul aria-label="Mail">
        {started}
        {threads.map((thread) => (
          <ThreadRow
            key={thread.id}
            thread={thread}
            onOpen={() => onOpen(thread.id)}
            onMove={{
              // What a search finds may lie anywhere.
              archive:
                view.role === "inbox" && !searching
                  ? () => onMove(thread.id, "archive")
                  : null,
              trash:
                view.role === "trash" ? null : () => onMove(thread.id, "trash"),
            }}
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
            {searching ? "No mail with those words" : NOTHING[view.only]}
          </p>
        )
      )}
      {!searching && view.only !== "unread" && !fetching && list.isSuccess && (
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

/** Which mail is shown, and what is seldom changed: one button instead of a row of them. */
function ViewMenu({
  accounts,
  view,
  onView,
  onConnect,
}: {
  accounts: MailAccountSchema[];
  view: MailView;
  onView: (view: MailView) => void;
  onConnect: () => void;
}) {
  const folders = useFolderOptions(accounts);
  const value = view.folderId ? `folder:${view.folderId}` : `role:${view.role}`;
  const account = accounts.find((a) => a.id === view.accountId);
  const name = [folders.find((f) => f.value === value)?.label, account?.email]
    .filter(Boolean)
    .join(", ");
  const openFolder = (picked: string) => {
    const [kind, id] = picked.split(":");
    onView({
      role: kind === "role" ? (id as MailView["role"]) : null,
      folderId: kind === "folder" ? id : null,
      accountId: kind === "folder" ? null : view.accountId,
      only: "all",
    });
  };
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <QuietButton
          className="-ml-2 min-w-0 px-2"
          aria-label={`${name}: change view`}
        >
          <span className="truncate type-heading text-strong">{name}</span>
          <ChevronDown />
        </QuietButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-h-[70vh] w-64">
        <DropdownMenuRadioGroup value={value} onValueChange={openFolder}>
          {folders.map((folder) => (
            <DropdownMenuRadioItem key={folder.value} value={folder.value}>
              <span className="truncate">{folder.label}</span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        {accounts.length > 1 && view.folderId === null && (
          <DropdownMenuSeparator />
        )}
        {accounts.length > 1 &&
          view.folderId === null &&
          accounts.map(({ id, email }) => (
            <DropdownMenuCheckboxItem
              key={id}
              checked={view.accountId === id}
              onCheckedChange={(only) =>
                onView({ ...view, accountId: only ? id : null })
              }
            >
              <span className="truncate">Only {email}</span>
            </DropdownMenuCheckboxItem>
          ))}
        <DropdownMenuSeparator />
        <MailSettingsItems onConnect={onConnect} />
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
  const search = useRef<HTMLInputElement>(null);
  /** The row to go to once the page has settled: it may be hidden until then. */
  const next = useRef<string | null>(null);
  useEffect(() => {
    if (next.current === null) return;
    const row = rows().find((r) => r.dataset.thread === next.current);
    next.current = null;
    (row ?? box.current)?.focus();
  });
  const rows = () => [
    ...(box.current?.querySelectorAll<HTMLElement>("[data-thread]") ?? []),
  ];
  /** The row that was clicked is out of sight, and the shortcuts need somewhere to land. */
  useEffect(() => {
    if (selected) box.current?.focus();
  }, [selected]);
  const [ends, setEnds] = useState({ first: true, last: true });
  useEffect(() => {
    const all = rows();
    const at = all.findIndex((r) => r.dataset.thread === selected);
    const first = at <= 0;
    const last = at === -1 || at === all.length - 1;
    if (first !== ends.first || last !== ends.last) setEnds({ first, last });
  });
  const step = (by: number) => {
    const all = rows();
    const at = all.findIndex((r) => r.dataset.thread === selected);
    const row = at === -1 ? undefined : all[at + by];
    if (row) open(row.dataset.thread ?? null);
  };
  const back = () => {
    next.current = selected;
    open(null);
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
  /** On to the next row, but it isn't opened: that would mark it as read before anyone has looked at it. */
  const moveThread = (id: string, to: MoveTarget) => {
    const all = rows().map((r) => r.dataset.thread ?? "");
    const at = all.indexOf(id);
    next.current = all[at + 1] ?? all[at - 1] ?? "";
    if (id === selected) open(null);
    move(id, to);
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
  const begun = drafts.filter((d) => d.id !== writing && hasWords(d));
  const searching = words.trim() !== "";
  const goTo = (place: Pick<MailView, "role" | "folderId" | "accountId">) => {
    open(null);
    setWords("");
    setView({ ...place, only: "all" });
  };
  const reading = selected !== null || draft !== undefined;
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
    const focused = target.closest<HTMLElement>("[data-thread]");
    const at = selected ?? focused?.dataset.thread;
    const thread = selected
      ? queryClient.getQueryData<MailThreadDetailSchema>(
          getMailThreadQueryKey({ client, path: { thread_id: selected } }),
        )
      : undefined;
    const last = answerable(thread);
    const by = STEPS[event.key];
    if (by) {
      // The arrows scroll the mail that is being read.
      if (selected && event.key.startsWith("Arrow")) return;
      if (draft) return;
      if (selected) step(by);
      else {
        const all = rows();
        (focused ? all[all.indexOf(focused) + by] : all[0])?.focus();
      }
    } else if (event.key === "c") writeNew();
    else if (event.key === "/" && !reading) search.current?.focus();
    else if (event.key === "Escape" && selected) back();
    else if (!at) return;
    else if (event.key === "e") {
      if (thread ? !thread.roles.includes("inbox") : current.role !== "inbox")
        return;
      moveThread(at, "archive");
    } else if (event.key === "#") {
      if (current.role === "trash") return;
      moveThread(at, "trash");
    } else if (!thread || !last || draft) return;
    else if (event.key === "r" || event.key === "a")
      reply(thread, event.key === "a");
    else if (event.key === "f" && !last.missing) forward(thread, last);
    else return;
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
  return (
    // Each shortcut has a button too.
    <div
      ref={box}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      className="flex h-full min-h-0 min-w-0 flex-1 flex-col outline-none"
    >
      <OutgoingMail onEdit={write} />
      <div className="@container/mail flex min-h-0 flex-1">
        <MailSidebar
          accounts={accounts}
          view={searching ? null : current}
          drafts={begun.length}
          onView={goTo}
          onWrite={writeNew}
          onConnect={() => onConnect()}
        />
        <div className="@container flex min-w-0 flex-1 flex-col">
          {/* Hidden rather than gone, so that it is where it was on the way back. */}
          <section
            aria-label="List"
            className={cn("flex min-h-0 flex-1 flex-col", reading && "hidden")}
          >
            <AccountNotices accounts={accounts} onReconnect={onConnect} />
            <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
              <div className="flex min-w-0 flex-1 @3xl:flex-none @4xl/mail:hidden">
                <ViewMenu
                  accounts={accounts}
                  view={current}
                  onView={setView}
                  onConnect={() => onConnect()}
                />
              </div>
              <SearchInput
                ref={search}
                className="order-1 w-full @3xl:order-none @3xl:max-w-lg @3xl:flex-1"
                placeholder="Search all mail…"
                aria-label="Search all mail"
                value={words}
                onChange={(e) => setWords(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    setWords("");
                    box.current?.focus();
                  }
                  if (e.key === "ArrowDown") rows()[0]?.focus();
                }}
              />
              <div className="ml-auto flex items-center gap-3">
                {current.role === "inbox" && !searching && (
                  <Segmented
                    label="Show"
                    value={current.only}
                    onChange={(only) => setView({ ...current, only })}
                    options={FILTERS}
                  />
                )}
                <PrimaryButton
                  className="@max-3xl:w-8 @max-3xl:px-0 @4xl/mail:hidden"
                  aria-label="New mail"
                  title="New mail"
                  onClick={writeNew}
                >
                  <PenLine />
                  <span className="@max-3xl:hidden">New mail</span>
                </PrimaryButton>
              </div>
            </div>
            <ThreadList
              key={`${folder} ${current.accountId} ${current.only}`}
              view={current}
              fetching={accounts.some((a) => a.fetching)}
              words={words}
              onOpen={open}
              onMove={moveThread}
              started={
                // Where they are looked for, and where they aren't forgotten.
                !searching &&
                (current.role === "inbox" || current.role === "drafts") && (
                  <StartedMail drafts={begun} onOpen={write} />
                )
              }
            />
          </section>
          {reading && (
            <section
              aria-label="Reading"
              className="min-h-0 flex-1 overflow-y-auto"
            >
              {selected ? (
                <MailThread
                  key={selected}
                  id={selected}
                  onBack={back}
                  onNewer={ends.first ? null : () => step(-1)}
                  onOlder={ends.last ? null : () => step(1)}
                  onMove={(to) => moveThread(selected, to)}
                  onReply={reply}
                  onForward={forward}
                  composer={composer}
                />
              ) : (
                <div className="mx-auto max-w-3xl p-4">{composer}</div>
              )}
            </section>
          )}
        </div>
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
                bin, and nothing is sent unless you press Send.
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
