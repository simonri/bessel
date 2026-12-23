import { Button } from "@bessel/ui/components/button";
import { type Query, useQueryClient } from "@tanstack/react-query";
import { format, isToday } from "date-fns";
import { useCallback, useSyncExternalStore } from "react";
import { isKept } from "@/lib/kept-queries";

/** On screen from an earlier visit, and the newer answer couldn't be fetched. */
function isOld(query: Query): boolean {
  const { data, status, fetchStatus } = query.state;
  return (
    isKept(query) &&
    query.isActive() &&
    data !== undefined &&
    (fetchStatus === "paused" || (status === "error" && fetchStatus === "idle"))
  );
}

/** Says so when a page shows what was kept on this device instead of the
 *  latest, since the two look the same. */
export function OldDataNotice() {
  const queryClient = useQueryClient();
  const cache = queryClient.getQueryCache();
  const subscribe = useCallback(
    (onChange: () => void) => cache.subscribe(onChange),
    [cache],
  );
  const oldest = useSyncExternalStore(
    subscribe,
    () =>
      cache
        .findAll({ predicate: isOld })
        .reduce<number | null>(
          (at, query) =>
            Math.min(at ?? Number.POSITIVE_INFINITY, query.state.dataUpdatedAt),
          null,
        ),
    () => null,
  );
  if (oldest === null) return null;

  const at = new Date(oldest);
  return (
    <div
      role="status"
      className="flex shrink-0 items-center justify-between gap-4 border-b border-white/[0.07] bg-surface px-6 py-2 text-13 text-muted max-md:px-4"
    >
      Couldn't get the latest. This is from{" "}
      {format(at, isToday(at) ? "HH:mm" : "d MMM HH:mm")}.
      <Button
        variant="ghost"
        size="sm"
        onClick={() =>
          void queryClient.refetchQueries({ type: "active", predicate: isOld })
        }
      >
        Try again
      </Button>
    </div>
  );
}
