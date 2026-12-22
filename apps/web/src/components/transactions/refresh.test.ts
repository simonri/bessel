import {
  getTransactionSummaryQueryKey,
  listCategoriesQueryKey,
  listTransactionsQueryKey,
} from "@bessel/client";
import { QueryClient } from "@tanstack/react-query";
import { expect, it } from "vitest";
import { client } from "@/lib/client";
import { refreshTransactions } from "./refresh";

it("refreshes the lists and the month's figures, and nothing else", () => {
  const queryClient = new QueryClient();
  const keys = [
    listTransactionsQueryKey({ client, query: { page: 2 } }),
    getTransactionSummaryQueryKey({ client, query: { year: 2026, month: 10 } }),
    listCategoriesQueryKey({ client }),
  ];
  for (const key of keys) queryClient.setQueryData(key, {});
  refreshTransactions(queryClient);
  expect(
    keys.map((key) => queryClient.getQueryState(key)?.isInvalidated),
  ).toEqual([true, true, false]);
});
