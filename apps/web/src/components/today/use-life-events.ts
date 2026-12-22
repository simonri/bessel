import { listMemoryEventsOptions } from "@bessel/client";
import { useQuery } from "@tanstack/react-query";
import { client } from "@/lib/client";

/** What happened and what's coming, for the parts of Today that use Life. */
export function useLifeEvents() {
  const { data } = useQuery(
    listMemoryEventsOptions({ client, query: { diary: false, limit: 200 } }),
  );
  return data?.events ?? [];
}
