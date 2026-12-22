import type { QueryClient } from "@tanstack/react-query";

const AFFECTED = new Set(["listTransactions", "getTransactionSummary"]);

/** After a transaction changes: the lists it is in, and the month's figures beside them. */
export function refreshTransactions(queryClient: QueryClient): void {
  void queryClient.invalidateQueries({
    predicate: ({ queryKey: [first] }) =>
      AFFECTED.has((first as { _id?: string } | undefined)?._id ?? ""),
  });
}
