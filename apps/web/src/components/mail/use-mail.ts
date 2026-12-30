import {
  changeMailSettingsMutation,
  checkMail,
  type FolderRole,
  fetchOlderMailMutation,
  getMailThreadOptions,
  getMailThreadQueryKey,
  listMailAccountsOptions,
  listMailAccountsQueryKey,
  listMailThreads,
  listMailThreadsQueryKey,
  type MailAccountListResponse,
  type MailAccountSchema,
  type MailThreadListResponse,
  type MailThreadSchema,
  searchMail,
  startMailGoogleConnect,
  updateMailThreadMutation,
} from "@bessel/client";
import {
  type InfiniteData,
  type QueryClient,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { useDebounced } from "@/hooks/use-debounced";
import { errorDetail } from "@/lib/api-error";
import { client } from "@/lib/client";

const REFRESH_MS = 10_000;
const FETCHING_REFRESH_MS = 3_000;
/** While the page is open the mailboxes are looked at this often. */
const CHECK_MS = 10_000;
/** Until a check is done, so what came shows at once. */
const CHECKING_REFRESH_MS = 1_000;
const CHECK_TIMEOUT_MS = 20_000;
/** So that a press is seen even when the answer is there at once. */
const SHORTEST_SPIN_MS = 600;
const LOCAL_SEARCH_DELAY_MS = 200;
const PROVIDER_SEARCH_DELAY_MS = 700;
const SHORTEST_SEARCH = 2;

/** What the list shows: one kind of folder in every account, or a single folder. */
export interface MailView {
  role: FolderRole | null;
  folderId: string | null;
  accountId: string | null;
  only: MailFilter;
}

/** Unread mail, or what a person wrote rather than a newsletter or a receipt. */
export type MailFilter = "all" | "unread" | "people";

type Pages = InfiniteData<MailThreadListResponse>;

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

const listsKey = () => listMailThreadsQueryKey({ client });

export function refreshMail(queryClient: QueryClient) {
  return Promise.all(
    [listMailAccountsQueryKey({ client }), listsKey()].map((queryKey) =>
      queryClient.invalidateQueries({ queryKey }),
    ),
  );
}

export function useMailAccounts(every = REFRESH_MS) {
  return useQuery({
    ...listMailAccountsOptions({ client }),
    refetchInterval: ({ state }) =>
      state.data?.accounts.some((a) => a.fetching)
        ? Math.min(every, FETCHING_REFRESH_MS)
        : every,
  });
}

/** Whether a mail's pictures are fetched from the web without asking. */
export function useMailPictures() {
  const queryClient = useQueryClient();
  const queryKey = listMailAccountsQueryKey({ client });
  const { data } = useMailAccounts();
  const { mutate } = useMutation({
    ...changeMailSettingsMutation({ client }),
    onMutate: async ({ body }) => {
      await queryClient.cancelQueries({ queryKey });
      queryClient.setQueryData<MailAccountListResponse>(
        queryKey,
        (old) => old && { ...old, show_pictures: body.show_pictures },
      );
    },
    onError: (error) => {
      toast.error(errorDetail(error, "Couldn't save that"));
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey }),
  });
  return {
    always: data?.show_pictures ?? false,
    setAlways: (show_pictures: boolean) => mutate({ body: { show_pictures } }),
  };
}

/** The accounts that are being looked at, and since when. */
interface MailCheck {
  since: number;
  ids: string[];
}

/** Asks for new mail while the page is looked at, and reads the lists again when something came or changed. */
export function useWatchMail() {
  const queryClient = useQueryClient();
  const [check, setCheck] = useState<MailCheck | null>(null);
  const query = useMailAccounts(check ? CHECKING_REFRESH_MS : undefined);
  const accounts = query.data?.accounts;
  const connected = (accounts?.length ?? 0) > 0;
  /** Asked for by hand, and not answered yet. */
  const [asked, setAsked] = useState(false);

  const ask = useCallback(async () => {
    const { data } = await checkMail({ client, throwOnError: true });
    if (data.account_ids.length > 0)
      // One that has had no answer isn't started over by the next: it has to end.
      setCheck(
        (going) =>
          going ?? { since: data.asked_at.getTime(), ids: data.account_ids },
      );
    return data.account_ids.length > 0;
  }, []);

  useEffect(() => {
    if (!connected) return;
    const look = () => {
      // The timed syncs go on without it, and say so if they fail.
      if (document.visibilityState === "visible") ask().catch(() => {});
    };
    look();
    const timer = setInterval(look, CHECK_MS);
    document.addEventListener("visibilitychange", look);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", look);
    };
  }, [connected, ask]);

  const done =
    check?.ids.every((id) => {
      const account = accounts?.find((a) => a.id === id);
      return !account || (account.last_synced_at?.getTime() ?? 0) > check.since;
    }) ?? false;
  useEffect(() => {
    if (!check) return;
    const finish = () => {
      setCheck(null);
      setAsked(false);
    };
    if (done) return finish();
    const timer = setTimeout(() => {
      finish();
      if (asked)
        toast.error("Couldn't check for new mail. Bessel keeps trying.");
    }, CHECK_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [check, done, asked]);

  const refresh = async () => {
    setAsked(true);
    try {
      const [started] = await Promise.all([ask(), wait(SHORTEST_SPIN_MS)]);
      // It was looked at a moment ago, or is being looked at already.
      if (!started && !check) setAsked(false);
    } catch (error) {
      setAsked(false);
      toast.error(errorDetail(error, "Couldn't check for new mail"));
    }
  };

  const changed = accounts
    ?.map((a) => `${a.id}:${a.changed_at?.getTime() ?? 0}`)
    .join();
  const seen = useRef(false);
  useEffect(() => {
    if (changed === undefined) return;
    // The first answer comes along with the lists themselves.
    if (seen.current)
      void queryClient.invalidateQueries({ queryKey: listsKey() });
    seen.current = true;
  }, [changed, queryClient]);

  return { ...query, refresh, refreshing: asked };
}

export function useMailThreads(view: MailView, words: string, enabled = true) {
  const search = useDebounced(words.trim(), LOCAL_SEARCH_DELAY_MS);
  const query = search
    ? { search }
    : {
        role: view.role,
        folder_id: view.folderId,
        account_id: view.accountId,
        unread: view.only === "unread",
        people: view.only === "people",
      };
  return useInfiniteQuery({
    queryKey: listMailThreadsQueryKey({ client, query }),
    queryFn: async ({ pageParam, signal }) => {
      const { data } = await listMailThreads({
        client,
        query: { ...query, cursor: pageParam },
        signal,
        throwOnError: true,
      });
      return data;
    },
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next_cursor,
    enabled,
  });
}

/** Has Gmail and iCloud look through the texts too, once the typing has stopped. */
export function useProviderSearch(words: string) {
  const query = useDebounced(words.trim(), PROVIDER_SEARCH_DELAY_MS);
  const current = words.trim();
  const enabled = query.length >= SHORTEST_SEARCH && query === current;
  const found = useQuery({
    queryKey: ["mail-search", query],
    queryFn: async ({ signal }) => {
      const { data } = await searchMail({
        client,
        body: { query },
        signal,
        throwOnError: true,
      });
      return data;
    },
    enabled,
    staleTime: 60_000,
  });
  return {
    threads: enabled ? found.data?.threads : undefined,
    failed: found.isError
      ? ["the mail providers"]
      : (enabled && found.data?.failed) || [],
    searching:
      current.length >= SHORTEST_SEARCH && (!enabled || found.isFetching),
  };
}

/** Both lists as one, newest first, each conversation once. */
export function mergeThreads(
  here: MailThreadSchema[],
  there: MailThreadSchema[] = [],
): MailThreadSchema[] {
  const byId = new Map([...there, ...here].map((t) => [t.id, t]));
  return [...byId.values()].sort(
    (a, b) => b.last_at.getTime() - a.last_at.getTime(),
  );
}

/** Read again when something came or changed in its mailbox, so an answer shows while it is open. */
export function useMailThread(id: string) {
  const thread = useQuery(
    getMailThreadOptions({ client, path: { thread_id: id } }),
  );
  const { data } = useMailAccounts();
  const changed = data?.accounts
    .find((a) => a.id === thread.data?.account_id)
    ?.changed_at?.getTime();
  const { refetch } = thread;
  const seen = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (changed === undefined) return;
    if (seen.current !== undefined && seen.current !== changed) void refetch();
    seen.current = changed;
  }, [changed, refetch]);
  return thread;
}

function setUnread(queryClient: QueryClient, id: string, unread: boolean) {
  const change = (thread: MailThreadSchema) =>
    thread.id === id ? { ...thread, unread } : thread;
  queryClient.setQueriesData<Pages>({ queryKey: listsKey() }, (data) =>
    data?.pages
      ? {
          ...data,
          pages: data.pages.map((page) => ({
            ...page,
            threads: page.threads.map(change),
          })),
        }
      : data,
  );
  queryClient.setQueriesData<{ threads: MailThreadSchema[] }>(
    { queryKey: ["mail-search"] },
    (data) => data && { ...data, threads: data.threads.map(change) },
  );
}

/** Shows at once; put back, and said, when Gmail or iCloud didn't take it. */
export function useMarkThread() {
  const queryClient = useQueryClient();
  return useMutation({
    ...updateMailThreadMutation({ client }),
    onMutate: async ({ path, body }) => {
      await queryClient.cancelQueries({ queryKey: listsKey() });
      setUnread(queryClient, path.thread_id, body.unread);
    },
    onError: (error, { path, body }) => {
      setUnread(queryClient, path.thread_id, !body.unread);
      toast.error(errorDetail(error, "Couldn't mark it"));
    },
    onSettled: (_data, _error, { path, body }) => {
      void queryClient.invalidateQueries({
        queryKey: listMailAccountsQueryKey({ client }),
      });
      // Read again when it is opened next, and then marked as read again.
      if (body.unread)
        void queryClient.invalidateQueries({
          queryKey: getMailThreadQueryKey({ client, path }),
        });
    },
  });
}

export function useOlderMail() {
  const queryClient = useQueryClient();
  return useMutation({
    ...fetchOlderMailMutation({ client }),
    onSuccess: async ({ failed }) => {
      if (failed.length > 0)
        toast.error(`${failed.join(" and ")} didn't answer`);
      await queryClient.invalidateQueries({ queryKey: listsKey() });
    },
    onError: (error) => {
      toast.error(errorDetail(error, "Couldn't fetch older mail"));
    },
  });
}

/** Opens Google's page. Browsers only let a tab open straight from the click, so it opens empty and is sent on. */
export async function openGoogleSignIn(email: string): Promise<void> {
  const popup = window.electron ? null : window.open("", "_blank");
  try {
    const { data } = await startMailGoogleConnect({
      client,
      query: { email },
      throwOnError: true,
    });
    if (window.electron) await window.electron.shell.openExternal(data.url);
    else if (popup) popup.location.href = data.url;
    else window.location.assign(data.url);
  } catch (error) {
    popup?.close();
    throw error;
  }
}

/** The accounts' own folders, those with a name of their own last. */
export function useFolderOptions(accounts: MailAccountSchema[]) {
  return useMemo(() => {
    const several = accounts.length > 1;
    const roles = new Set(
      accounts.flatMap((a) => a.folders.map((f) => f.role)),
    );
    return [
      ...ROLES.filter(({ role }) => role === "inbox" || roles.has(role)).map(
        ({ role, label }) => ({
          value: `role:${role}`,
          label,
        }),
      ),
      ...accounts.flatMap((account) =>
        account.folders
          .filter((f) => f.role === null)
          .map((f) => ({
            value: `folder:${f.id}`,
            label: several ? `${f.name} - ${account.email}` : f.name,
          })),
      ),
    ];
  }, [accounts]);
}

export const ROLES: { role: FolderRole; label: string }[] = [
  { role: "inbox", label: "Inbox" },
  { role: "sent", label: "Sent" },
  { role: "drafts", label: "Drafts" },
  { role: "archive", label: "Archive" },
  { role: "junk", label: "Spam" },
  { role: "trash", label: "Bin" },
];
