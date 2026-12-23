import {
  listMemoryChangesOptions,
  listMemoryChangesQueryKey,
  listMemoryEventsQueryKey,
  listMemoryFactsQueryKey,
  listMemoryPeopleQueryKey,
  type MemoryChangeSchema,
  undoMemoryChangeMutation,
} from "@bessel/client";
import { Spinner } from "@bessel/ui/components/spinner";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { History } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import {
  EmptyState,
  Notice,
  Panel,
  SectionLabel,
  SoftButton,
} from "@/components/ui-kit";
import { errorDetail } from "@/lib/api-error";
import { client } from "@/lib/client";

const PAGE = 50;
const MAX = 200;

const ACTION: Record<MemoryChangeSchema["action"], string> = {
  added: "Added",
  changed: "Changed",
  replaced: "Replaced",
  ended: "No longer true",
};

function byDay(changes: MemoryChangeSchema[]) {
  const days = new Map<string, MemoryChangeSchema[]>();
  for (const change of changes) {
    const day = format(change.created_at, "EEEE d MMMM");
    days.set(day, [...(days.get(day) ?? []), change]);
  }
  return [...days];
}

function ChangeRow({
  change,
  pending,
  onUndo,
}: {
  change: MemoryChangeSchema;
  pending: boolean;
  onUndo: () => void;
}) {
  return (
    <div className="flex items-center gap-4 px-4 py-3">
      <span className="w-28 shrink-0 text-12 text-white/45">
        {change.undone ? "Undone" : ACTION[change.action]}
      </span>
      <div
        className={
          change.undone ? "min-w-0 flex-1 opacity-50" : "min-w-0 flex-1"
        }
      >
        <p className="text-12 text-white/50">{change.title}</p>
        {change.before && change.before !== change.after && (
          <p className="break-words text-13 text-white/45 line-through decoration-white/25">
            {change.before}
          </p>
        )}
        {change.after && (
          <p className="break-words text-13 text-white/85">{change.after}</p>
        )}
      </div>
      {change.can_undo && (
        <SoftButton
          aria-label={`Undo ${change.title}`}
          disabled={pending}
          onClick={onUndo}
        >
          Undo
        </SoftButton>
      )}
    </div>
  );
}

/** What Claude added, changed and ended in memory, newest first, each with a way back. */
export function LifeChanges() {
  const queryClient = useQueryClient();
  const [limit, setLimit] = useState(PAGE);
  const { data, isLoading, isError } = useQuery(
    listMemoryChangesOptions({ client, query: { limit } }),
  );
  const undo = useMutation({
    ...undoMemoryChangeMutation({ client }),
    onSuccess: () => {
      for (const queryKey of [
        listMemoryFactsQueryKey({ client }),
        listMemoryEventsQueryKey({ client }),
        listMemoryPeopleQueryKey({ client }),
      ])
        void queryClient.invalidateQueries({ queryKey });
      toast("Put back as it was");
    },
    onError: (error) => toast.error(errorDetail(error, "Couldn't undo it")),
    onSettled: () =>
      queryClient.invalidateQueries({
        queryKey: listMemoryChangesQueryKey({ client }),
      }),
  });
  if (isLoading)
    return <Spinner className="mx-auto my-10 size-5 text-white/50" />;
  if (isError)
    return <Notice tone="danger">Couldn't load what has changed.</Notice>;
  const changes = data?.changes ?? [];
  if (changes.length === 0)
    return (
      <EmptyState icon={<History />} title="No changes yet">
        What Claude adds, corrects and tidies in its memory shows up here, and
        you can undo it.
      </EmptyState>
    );
  return (
    <div className="flex flex-col gap-6">
      {byDay(changes).map(([day, items]) => (
        <section key={day} aria-label={day}>
          <SectionLabel>{day}</SectionLabel>
          <Panel>
            {items.map((change) => (
              <ChangeRow
                key={change.id}
                change={change}
                pending={undo.isPending}
                onUndo={() => undo.mutate({ path: { change_id: change.id } })}
              />
            ))}
          </Panel>
        </section>
      ))}
      {changes.length === limit && limit < MAX && (
        <SoftButton
          className="self-center"
          onClick={() => setLimit(Math.min(limit + PAGE, MAX))}
        >
          Show more
        </SoftButton>
      )}
    </div>
  );
}
