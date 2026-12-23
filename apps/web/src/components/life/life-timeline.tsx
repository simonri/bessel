import {
  type EventBrief,
  forgetMemoryEventMutation,
  listMemoryEventsOptions,
  listMemoryEventsQueryKey,
} from "@bessel/client";
import { Spinner } from "@bessel/ui/components/spinner";
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { CalendarHeart, Plus } from "lucide-react";
import { useDeferredValue, useState } from "react";
import { toast } from "sonner";
import { ConfirmDeleteDialog } from "@/components/confirm-delete-dialog";
import {
  EmptyState,
  Notice,
  OptionSelect,
  PrimaryButton,
  SearchInput,
  SoftButton,
} from "@/components/ui-kit";
import { client } from "@/lib/client";
import { EventDialog } from "./event-dialog";
import { EventList } from "./event-list";

const PAGE = 50;
const MAX = 200;
const SHOWN = [
  { value: "events", label: "Events" },
  { value: "chapters", label: "Weeks and months" },
  { value: "all", label: "Events and every day" },
] as const;

export function LifeTimeline() {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [shown, setShown] = useState<(typeof SHOWN)[number]["value"]>("events");
  const [limit, setLimit] = useState(PAGE);
  const [editing, setEditing] = useState<EventBrief | "new" | null>(null);
  const [forgetting, setForgetting] = useState<EventBrief | null>(null);
  const query = useDeferredValue(search.trim());

  const { data, isLoading, isError } = useQuery({
    ...listMemoryEventsOptions({
      client,
      query: {
        query: query || undefined,
        diary: shown !== "events",
        kind: shown === "chapters" ? "chapter" : undefined,
        limit,
      },
    }),
    placeholderData: keepPreviousData,
  });
  const refresh = () =>
    queryClient.invalidateQueries({
      queryKey: listMemoryEventsQueryKey({ client }),
    });
  const forget = useMutation({
    ...forgetMemoryEventMutation({ client }),
    onSuccess: () => {
      setForgetting(null);
      return refresh();
    },
    onError: () => toast.error("Couldn't forget it"),
  });
  const events = data?.events ?? [];

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center gap-2">
        <SearchInput
          aria-label="Search your timeline"
          placeholder="Search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="min-w-40 flex-1"
        />
        <OptionSelect
          aria-label="What to show"
          className="w-auto"
          value={shown}
          onChange={setShown}
          options={SHOWN}
        />
        <PrimaryButton onClick={() => setEditing("new")}>
          <Plus />
          Add event
        </PrimaryButton>
      </div>
      {isLoading ? (
        <Spinner className="mx-auto my-10 size-5 text-muted" />
      ) : isError ? (
        <Notice tone="danger">Couldn't load your timeline.</Notice>
      ) : events.length ? (
        <EventList
          events={events}
          onEdit={setEditing}
          onForget={setForgetting}
        />
      ) : (
        <EmptyState
          icon={<CalendarHeart />}
          title={query ? "Nothing matches" : "Nothing here yet"}
        >
          {!query &&
            "Claude adds what happens as you talk and as your reports run."}
        </EmptyState>
      )}
      {data && data.total > events.length && limit < MAX && (
        <SoftButton
          className="self-center"
          onClick={() => setLimit(Math.min(limit + PAGE, MAX))}
        >
          Show more
        </SoftButton>
      )}
      {data && data.total > events.length && limit >= MAX && (
        <p className="text-center text-12 text-muted">
          Showing the newest {MAX} of {data.total}. Search to find older ones.
        </p>
      )}
      <EventDialog
        open={editing !== null}
        event={editing === "new" ? null : editing}
        onClose={() => setEditing(null)}
        onSaved={() => void refresh()}
      />
      <ConfirmDeleteDialog
        open={forgetting !== null}
        onOpenChange={(open) => !open && setForgetting(null)}
        title="Forget this event?"
        description={`Claude will no longer know about "${forgetting?.title}".`}
        confirmLabel="Forget event"
        pendingLabel="Forgetting…"
        isPending={forget.isPending}
        onConfirm={() =>
          forgetting && forget.mutate({ path: { event_id: forgetting.id } })
        }
      />
    </div>
  );
}
