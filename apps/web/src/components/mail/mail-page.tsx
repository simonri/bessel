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
  PanelRight,
  Paperclip,
  PenLine,
  RefreshCw,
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
import { timeAgo } from "@/lib/time-ago";
import { userStorage } from "@/lib/user-storage";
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
import { MAIL_BAR, MailRow } from "./mail-row";
import { MailSettingsItems } from "./mail-settings";
import { MailSidebar } from "./mail-sidebar";
import { forwardSubject, mailDate, threadPeople } from "./mail-text";
import { answerable, MailThread } from "./mail-thread";
import {
  type MailView,
  mergeThreads,
  useFolderOptions,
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
const SPLIT_KEY = "bessel:mail-split";
/** As wide as `@3xl/pane`, where the styles put the two side by side. */
const SPLIT_PX = 768;
const NEAR_THE_END_PX = 600;

function ThreadRow({
  thread,
  picked,
  onOpen,
  onMove,
}: {
  thread: MailThreadSchema;
  picked: boolean;
  onOpen: () => void;
  onMove: { archive: (() => void) | null; trash: (() => void) | null };
}) {
  return (
    <MailRow
      id={thread.id}
      picked={picked}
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
        className="px-4"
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
      <Notice
        key={account.id}
        flush
        className="px-4"
        tone="warning"
        icon={<AlertTriangle />}
      >
        No new mail from {account.email}: {account.error}. Bessel keeps trying.
      </Notice>
    ) : account.fetching ? (
      <Notice key={account.id} flush className="px-4" icon={<Spinner />}>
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
  selected,
  onOpen,
  onMove,
  started,
}: {
  view: MailView;
  /** The last year is still coming in, so the end of the list isn't the end yet. */
  fetching: boolean;
  words: string;
  selected: string | null;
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
    <div className="min-h-0 flex-1 overflow-y-auto pb-4" onScroll={onScroll}>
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
            picked={thread.id === selected}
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
        <EmptyState className="m-4" title="Couldn't load the mail">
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
          <p className="px-4 pt-8 pb-2 text-center text-13 text-muted">
            {searching ? "No mail with those words" : NOTHING[view.only]}
          </p>
        )
      )}
      {!searching && view.only !== "unread" && !fetching && list.isSuccess && (
        <div className="flex justify-center px-4 pt-3">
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

/** When every account had been looked at. */
function lastChecked(accounts: MailAccountSchema[]): string {
  const times = accounts
    .filter((a) => !a.needs_reconnect)
    .map((a) => a.last_synced_at?.getTime() ?? 0);
  const oldest = Math.min(...times);
  return times.length > 0 && oldest > 0
    ? `checked ${timeAgo(oldest)}`
    : "not checked yet";
}

function Mailbox({
  accounts,
  refreshing,
  onRefresh,
  onConnect,
}: {
  accounts: MailAccountSchema[];
  refreshing: boolean;
  onRefresh: () => void;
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
  const [split, setSplit] = useState(
    () => userStorage.getItem(SPLIT_KEY) !== "off",
  );
  const pane = useRef<HTMLDivElement>(null);
  /** Whether the list and a mail are side by side now: chosen, and there is room. */
  const beside = () => split && (pane.current?.clientWidth ?? 0) >= SPLIT_PX;
  const toggleSplit = () => {
    userStorage.setItem(SPLIT_KEY, split ? "off" : "on");
    setSplit(!split);
  };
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
    if (!selected) return;
    box.current?.focus();
    rows()
      .find((r) => r.dataset.thread === selected)
      ?.scrollIntoView?.({ block: "nearest" });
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
  /**
   * On to the next mail. Beside the list it opens at once, as it is in view;
   * otherwise its row is only stood on, so that it isn't marked as read unseen.
   */
  const moveThread = (id: string, to: MoveTarget) => {
    const all = rows().map((r) => r.dataset.thread ?? "");
    const at = all.indexOf(id);
    const following = all[at + 1] ?? all[at - 1] ?? null;
    if (!beside()) {
      next.current = following ?? "";
      if (id === selected) open(null);
    } else if (id === selected) open(following);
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
      if (
        selected &&
        event.key.startsWith("Arrow") &&
        (!beside() || target.closest("[data-reading]"))
      )
        return;
      if (draft) return;
      if (selected) step(by);
      else {
        const all = rows();
        (focused ? all[all.indexOf(focused) + by] : all[0])?.focus();
      }
    } else if (event.key === "c") writeNew();
    else if (event.key === "/" && (!reading || beside()))
      search.current?.focus();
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
        <div ref={pane} className="@container/pane flex min-w-0 flex-1">
          {/* Hidden rather than gone, so that it is where it was on the way back. */}
          <section
            aria-label="List"
            className={cn(
              "@container flex min-w-0 flex-1 flex-col",
              reading && "hidden",
              split &&
                "@3xl/pane:flex @3xl/pane:w-80 @3xl/pane:flex-none @3xl/pane:border-r @3xl/pane:border-white/[0.07] @5xl/pane:w-96",
            )}
          >
            {/* In a narrow list the filter gets a line of its own under the bar. */}
            <div className={cn(MAIL_BAR, "flex-wrap gap-x-3 px-4")}>
              <div className="flex max-w-2/5 min-w-0 shrink-0 @4xl/mail:hidden">
                <ViewMenu
                  accounts={accounts}
                  view={current}
                  onView={setView}
                  onConnect={() => onConnect()}
                />
              </div>
              <SearchInput
                ref={search}
                className="mt-3 mb-[11px] flex-1 @3xl:max-w-lg"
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
              {current.role === "inbox" && !searching && (
                <div className="order-last -mx-4 flex h-11 w-[calc(100%+2rem)] items-center border-t border-white/[0.07] px-4 @3xl:order-none @3xl:mx-0 @3xl:ml-auto @3xl:w-auto @3xl:border-0 @3xl:px-0">
                  <Segmented
                    label="Show"
                    value={current.only}
                    onChange={(only) => setView({ ...current, only })}
                    options={FILTERS}
                  />
                </div>
              )}
              <IconButton
                size="default"
                className={cn(
                  (current.role !== "inbox" || searching) && "ml-auto",
                )}
                aria-label="Check for new mail"
                title={`Check for new mail - ${lastChecked(accounts)}`}
                aria-busy={refreshing}
                disabled={refreshing}
                onClick={onRefresh}
              >
                <RefreshCw className={cn(refreshing && "animate-spin")} />
              </IconButton>
              <IconButton
                size="default"
                className={cn(
                  "-ml-2 hidden @3xl/pane:flex",
                  split && "bg-white/[0.06] text-normal",
                )}
                aria-label="Read beside the list"
                aria-pressed={split}
                onClick={toggleSplit}
              >
                <PanelRight />
              </IconButton>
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
            <AccountNotices accounts={accounts} onReconnect={onConnect} />
            <ThreadList
              key={`${folder} ${current.accountId} ${current.only}`}
              view={current}
              fetching={accounts.some((a) => a.fetching)}
              words={words}
              selected={selected}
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
          {split && !reading && (
            <div className="hidden min-w-0 flex-1 flex-col @3xl/pane:flex">
              <div className={MAIL_BAR} />
              <p className="flex flex-1 items-center justify-center px-4 text-13 text-muted">
                Choose a mail to read it here
              </p>
            </div>
          )}
          {reading && (
            <section
              // Another mail starts from its top.
              key={selected ?? "new"}
              aria-label="Reading"
              data-reading
              className="@container min-w-0 flex-1 overflow-y-auto"
            >
              {selected ? (
                <MailThread
                  key={selected}
                  id={selected}
                  split={split}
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
  const { data, isError, refetch, refresh, refreshing } = useWatchMail();
  const accounts = data?.accounts;
  const [connecting, setConnecting] = useState<{ email?: string } | null>(null);

  return (
    <>
      {accounts && accounts.length > 0 ? (
        <Mailbox
          accounts={accounts}
          refreshing={refreshing}
          onRefresh={() => void refresh()}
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
