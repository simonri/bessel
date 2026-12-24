// @vitest-environment jsdom
import {
  getMontroseQueryKey,
  listBankConnectionsQueryKey,
  listCategoryRulesQueryKey,
  listMemoryFactsQueryKey,
  listRecipesQueryKey,
  listTasksQueryKey,
  listTransactionsQueryKey,
} from "@bessel/client";
import {
  persistQueryClientRestore,
  persistQueryClientSubscribe,
} from "@tanstack/react-query-persist-client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { client } from "@/lib/client";
import { makeQueryClient } from "@/providers/react-query";
import { forgetKeptQueries, keptQueriesOptions } from "./kept-queries";

const disk = vi.hoisted(() => new Map<string, unknown>());
vi.mock("idb-keyval", () => ({
  get: async (key: string) => structuredClone(disk.get(key)),
  set: async (key: string, value: unknown) => {
    disk.set(key, structuredClone(value));
  },
  del: async (key: string) => {
    disk.delete(key);
  },
}));

const user = vi.hoisted(() => ({ name: "anna" as string | null }));
vi.mock("@/lib/user-storage", () => ({
  userStorageKey: (key: string) => user.name && `${user.name}:${key}`,
}));

const TASKS = listTasksQueryKey({ client, query: { page: 1 } });
const DAY = 86_400_000;

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(2026, 9, 6, 9) });
  disk.clear();
  user.name = "anna";
});
afterEach(() => vi.useRealTimers());

/** One visit: what it left behind is on the disk when this returns. */
async function visit(answers: [readonly unknown[], unknown][]) {
  const queryClient = makeQueryClient();
  const stop = persistQueryClientSubscribe({
    queryClient,
    ...keptQueriesOptions(),
  });
  for (const [key, data] of answers) queryClient.setQueryData(key, data);
  await vi.advanceTimersByTimeAsync(1_000);
  stop();
}

async function nextVisit(options = keptQueriesOptions()) {
  const queryClient = makeQueryClient();
  await persistQueryClientRestore({ queryClient, ...options });
  return queryClient;
}

it("opens with the last visit's answer, and when it was from", async () => {
  await visit([[TASKS, { items: ["Water the plants"] }]]);
  const at = Date.now() - 1_000;
  await vi.advanceTimersByTimeAsync(DAY);

  const queryClient = await nextVisit();

  expect(queryClient.getQueryState(TASKS)).toMatchObject({
    data: { items: ["Water the plants"] },
    dataUpdatedAt: at,
  });
  // Still there after the usual five minutes, for a page opened later.
  await vi.advanceTimersByTimeAsync(3_600_000);
  expect(queryClient.getQueryData(TASKS)).toBeDefined();
});

it("leaves memory and what was searched for off the disk", async () => {
  await visit([
    [TASKS, "tasks"],
    [listMemoryFactsQueryKey({ client }), "private"],
    [
      listTransactionsQueryKey({ client, query: { search: "gift" } }),
      "searched",
    ],
  ]);

  const kept = JSON.stringify([...disk.values()]);
  expect(kept).toContain("tasks");
  expect(kept).not.toContain("private");
  expect(kept).not.toContain("searched");
});

it("asks again for what is edited whole or acted on", async () => {
  await visit([
    [TASKS, "tasks"],
    [listRecipesQueryKey({ client }), "acted on"],
    [listCategoryRulesQueryKey({ client }), "acted on"],
    [listBankConnectionsQueryKey({ client }), "acted on"],
    [getMontroseQueryKey({ client }), "acted on"],
  ]);

  const kept = JSON.stringify([...disk.values()]);
  expect(kept).toContain("tasks");
  expect(kept).not.toContain("acted on");
});

it("starts over after a week, and when the API's answers changed shape", async () => {
  await visit([[TASKS, "tasks"]]);
  expect(keptQueriesOptions().buster).toMatch(/^[0-9a-f]{16}$/);
  const changed = await nextVisit({ ...keptQueriesOptions(), buster: "new" });
  expect(changed.getQueryData(TASKS)).toBeUndefined();

  await visit([[TASKS, "tasks"]]);
  await vi.advanceTimersByTimeAsync(7 * DAY);
  expect((await nextVisit()).getQueryData(TASKS)).toBeUndefined();
});

it("shows one user nothing of another's", async () => {
  await visit([[TASKS, "tasks"]]);
  user.name = "bo";
  expect((await nextVisit()).getQueryData(TASKS)).toBeUndefined();
});

it("removes it all at logout, and a write still waiting doesn't bring it back", async () => {
  await visit([[TASKS, "tasks"]]);
  const queryClient = makeQueryClient();
  const stop = persistQueryClientSubscribe({
    queryClient,
    ...keptQueriesOptions(),
  });
  queryClient.setQueryData(TASKS, "newer");

  const forgotten = forgetKeptQueries();
  user.name = null;
  await forgotten;
  await vi.advanceTimersByTimeAsync(5_000);
  stop();

  expect(disk.size).toBe(0);
});
