import type { Query, QueryClient } from "@tanstack/react-query";
import type {
  PersistedClient,
  Persister,
  PersistQueryClientOptions,
} from "@tanstack/react-query-persist-client";
import { del, get, set } from "idb-keyval";
import { userStorageKey } from "@/lib/user-storage";

/**
 * Answers kept on this device, so a page opens with what it showed last and
 * catches up while you look at it, instead of waiting for the server.
 *
 * Left out on purpose: memory, moods, questions, what you wonder, prepared
 * work, people and where you have been, which are too private to leave lying on
 * a disk. Also what a page acts on rather than shows: recipes and category
 * rules are edited and saved whole, so an old copy would undo what was changed
 * elsewhere, and the bank connections tell whether a new one just came in.
 */
const KEPT = [
  "getMe",
  "listProjects",
  "listTasks",
  "listCalendarAccounts",
  "listCalendarEvents",
  "getAccountsOverview",
  "listBankAccounts",
  "getAvanza",
  "getNetWorthHistory",
  "listTransactions",
  "listTransactionTags",
  "getTransactionSummary",
  "getMonthlyFlow",
  "spendingByCategory",
  "listRecurringPayments",
  "listSubscriptions",
  "listCategories",
  "getInvestmentAccounts",
  "getInvestmentPerformance",
  "getInvestmentAllocation",
  "getHoldings",
  "listTrades",
  "listCounters",
  "listTimeProjects",
] as const;

/** A hash of the API's schema, from vite.config.ts. */
declare const __API_SCHEMA__: string;

const KEEP_MS = 7 * 24 * 3_600_000;
const WRITE_DELAY_MS = 1_000;
// Storage that doesn't answer mustn't hold up the app.
const READ_TIMEOUT_MS = 500;
const STORAGE_KEY = "bessel:queries";

export function isKept(query: Query): boolean {
  return query.meta?.kept === true;
}

/** What someone typed isn't asked for again, and isn't ours to leave behind. */
function isSearch(query: Query): boolean {
  const [key] = query.queryKey as [{ query?: { search?: string | null } }];
  return Boolean(key?.query?.search);
}

/** Marks the kept queries, and holds on to them in memory for as long. */
export function keepQueries(queryClient: QueryClient) {
  for (const id of KEPT)
    queryClient.setQueryDefaults([{ _id: id }], {
      gcTime: KEEP_MS,
      meta: { kept: true },
    });
}

const timeout = (ms: number) =>
  new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), ms));

/** Writes at most once a second, and nothing once the user has logged out. */
function createPersister(): Persister {
  let latest: PersistedClient | undefined;
  let waiting = false;

  const write = async () => {
    waiting = false;
    const key = userStorageKey(STORAGE_KEY);
    if (key === null || latest === undefined) return;
    // A full or blocked disk only means the next start waits for the server.
    await set(key, latest).catch(() => {});
  };

  return {
    persistClient: (client) => {
      latest = client;
      if (waiting) return;
      waiting = true;
      setTimeout(write, WRITE_DELAY_MS);
    },
    restoreClient: async () => {
      const key = userStorageKey(STORAGE_KEY);
      if (key === null) return undefined;
      return Promise.race([
        get<PersistedClient>(key).catch(() => undefined),
        timeout(READ_TIMEOUT_MS),
      ]);
    },
    removeClient: async () => {
      const key = userStorageKey(STORAGE_KEY);
      if (key !== null) await del(key).catch(() => {});
    },
  };
}

export function keptQueriesOptions(): Omit<
  PersistQueryClientOptions,
  "queryClient"
> {
  return {
    persister: createPersister(),
    maxAge: KEEP_MS,
    // An answer in another shape than this version expects is no use.
    buster: __API_SCHEMA__,
    dehydrateOptions: {
      shouldDehydrateMutation: () => false,
      shouldDehydrateQuery: (query) =>
        isKept(query) &&
        !isSearch(query) &&
        query.state.data !== undefined &&
        Date.now() - query.state.dataUpdatedAt < KEEP_MS,
    },
  };
}

/** Removes what is kept for the current user. Call before their storage is
 *  cleared, which forgets whose it is. */
export async function forgetKeptQueries() {
  const key = userStorageKey(STORAGE_KEY);
  if (key === null) return;
  await Promise.race([del(key).catch(() => {}), timeout(READ_TIMEOUT_MS)]);
}
