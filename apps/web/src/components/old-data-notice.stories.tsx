import { listTasksQueryKey } from "@bessel/client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { addMinutes, startOfDay, subDays } from "date-fns";
import { useState } from "react";
import { screen } from "storybook/test";
import preview from "#.storybook/preview";
import { client } from "@/lib/client";
import { OldDataNotice } from "./old-data-notice";

/** A page showing what was kept `daysAgo`, that can't get anything newer. */
function OldPage({ daysAgo }: { daysAgo: number }) {
  const queryClient = useQueryClient();
  const queryKey = listTasksQueryKey({ client });
  useState(() => {
    const at = subDays(startOfDay(new Date()), daysAgo);
    queryClient.setQueryData(queryKey, [], {
      updatedAt: addMinutes(at, 5).getTime(),
    });
  });
  useQuery({
    queryKey,
    queryFn: () => Promise.reject(new Error("Couldn't reach the server")),
    retry: false,
  });
  return <OldDataNotice />;
}

const meta = preview.meta({
  component: OldPage,
  parameters: { flush: true },
  play: async () => {
    await screen.findByRole("status");
  },
});

export const EarlierToday = meta.story({
  args: { daysAgo: 0 },
});

export const DaysAgo = meta.story({
  args: { daysAgo: 3 },
});
