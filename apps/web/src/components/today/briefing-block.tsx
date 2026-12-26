import {
  type BriefingItem,
  getBriefingOptions,
  getBriefingQueryKey,
  type ItemState,
  settleBriefingItemMutation,
} from "@bessel/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Card, CardList, QuietButton, SoftButton } from "@/components/ui-kit";
import { useTaskCacheHelpers } from "@/hooks/use-task-cache";
import { errorDetail } from "@/lib/api-error";
import { client } from "@/lib/client";
import { apiDate } from "@/lib/local-day";

function outcome(item: BriefingItem, state: ItemState): string {
  if (state === "done")
    return item.task_id ? `“${item.title}” ticked off` : `“${item.title}” done`;
  return item.moves_task
    ? `“${item.title}” moved to tomorrow`
    : `“${item.title}” hidden for today`;
}

/** What this morning's run found that costs to miss. */
export function useBriefing(day: string) {
  const queryClient = useQueryClient();
  const options = { client, query: { day: apiDate(day) } };
  const tasks = useTaskCacheHelpers();
  const { data } = useQuery({
    ...getBriefingOptions(options),
    refetchInterval: 5 * 60_000,
    refetchOnWindowFocus: "always",
  });
  const refresh = () => {
    tasks.invalidateAll();
    return queryClient.invalidateQueries({
      queryKey: getBriefingQueryKey(options),
    });
  };
  const undo = useMutation({
    ...settleBriefingItemMutation({ client }),
    onError: (error) => toast.error(errorDetail(error, "Couldn't undo")),
    onSettled: refresh,
  });
  const settle = useMutation({
    ...settleBriefingItemMutation({ client }),
    onError: (error) => toast.error(errorDetail(error, "Couldn't save it")),
    onSettled: refresh,
  });
  const briefing = data?.briefing;
  return {
    items: briefing?.items ?? [],
    closing: briefing?.closing ?? null,
    pending: settle.isPending || undo.isPending,
    settle: (item: BriefingItem, state: "done" | "later") => {
      if (!briefing) return;
      const path = { briefing_id: briefing.id, item_id: item.id };
      settle.mutate(
        { path, body: { state } },
        {
          onSuccess: () =>
            toast(outcome(item, state), {
              action: {
                label: "Undo",
                onClick: () => undo.mutate({ path, body: { state: "open" } }),
              },
            }),
        },
      );
    },
  };
}

/** Each thing with what happens otherwise, and a click to be rid of it. */
export function BriefingCard({
  items,
  closing,
  pending,
  onSettle,
  onOpenTask,
}: {
  items: readonly BriefingItem[];
  closing: string | null;
  pending: boolean;
  onSettle: (item: BriefingItem, state: "done" | "later") => void;
  onOpenTask: (id: string) => void;
}) {
  if (items.length === 0) return null;
  return (
    <Card title="Costs to miss">
      <CardList>
        {items.map((item) => {
          const { task_id: taskId, url } = item;
          return (
            <li
              key={item.id}
              className="flex flex-wrap items-center gap-x-4 gap-y-2 px-2 py-2.5"
            >
              <div className="min-w-0 flex-1 basis-64 wrap-anywhere">
                {taskId ? (
                  <button
                    type="button"
                    onClick={() => onOpenTask(taskId)}
                    className="text-left text-14 text-strong hover:underline"
                  >
                    {item.title}
                  </button>
                ) : (
                  <p className="text-14 text-strong">{item.title}</p>
                )}
                <p className="mt-0.5 text-13 text-muted">{item.why}</p>
              </div>
              {/* biome-ignore lint/a11y/useSemanticElements: a fieldset can't shrink with the row */}
              <div
                role="group"
                aria-label={item.title}
                className="flex max-w-full flex-wrap items-center gap-1.5"
              >
                {url && (
                  <SoftButton
                    wraps
                    className="min-h-7 py-1"
                    onClick={() => window.open(url, "_blank", "noopener")}
                  >
                    Open {new URL(url).hostname.replace(/^www\./, "")}
                  </SoftButton>
                )}
                <SoftButton
                  disabled={pending}
                  onClick={() => onSettle(item, "done")}
                >
                  Done
                </SoftButton>
                <QuietButton
                  disabled={pending}
                  onClick={() => onSettle(item, "later")}
                >
                  {item.moves_task ? "Move to tomorrow" : "Hide for today"}
                </QuietButton>
              </div>
            </li>
          );
        })}
      </CardList>
      {closing && <p className="mt-3 text-13 text-muted">{closing}</p>}
    </Card>
  );
}
