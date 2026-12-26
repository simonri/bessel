import {
  followUpLookupMutation,
  type LookupEntry,
  type LookupSchema,
  listClosedLookupsOptions,
  listClosedLookupsQueryKey,
  listLookupsQueryKey,
  makeLookupATaskMutation,
  updateLookupMutation,
} from "@bessel/client";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@bessel/ui/components/dialog";
import { ROW_STYLE } from "@bessel/ui/lib/control-style";
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { format } from "date-fns";
import { type FormEvent, useDeferredValue, useState } from "react";
import { toast } from "sonner";
import { Prose } from "@/components/prose";
import {
  PrimaryButton,
  QuietButton,
  SearchInput,
  SoftButton,
  TextInput,
} from "@/components/ui-kit";
import { useTaskCacheHelpers } from "@/hooks/use-task-cache";
import { errorDetail } from "@/lib/api-error";
import { client } from "@/lib/client";
import { parseDueDate } from "@/lib/task-format";

/** What a question's last answer says, to show under it in a list. */
export const latestAnswer = (lookup: LookupSchema) =>
  lookup.entries.filter((entry) => entry.kind !== "asked").at(-1);

export function useRefreshLookups() {
  const queryClient = useQueryClient();
  return () =>
    Promise.all([
      queryClient.invalidateQueries({
        queryKey: listLookupsQueryKey({ client }),
      }),
      queryClient.invalidateQueries({
        queryKey: listClosedLookupsQueryKey({ client }),
      }),
    ]);
}

function Entry({ entry }: { entry: LookupEntry }) {
  if (entry.kind === "asked") {
    return (
      <p className="self-end rounded-lg bg-white/[0.06] px-3 py-2 text-13 text-normal wrap-anywhere">
        {entry.text}
      </p>
    );
  }
  return (
    <div className="flex min-w-0 flex-col gap-2 text-13 text-normal wrap-anywhere">
      <p className="type-caption text-muted">
        {entry.kind === "found" ? "Found" : "Couldn't find it"}{" "}
        {format(entry.at, "d MMM, HH:mm")}
      </p>
      <p className="text-14 text-strong">{entry.text}</p>
      {entry.details && <Prose text={entry.details} />}
      {entry.reminder && (
        <p>
          In your tasks for {format(parseDueDate(entry.reminder.due), "d MMM")}:{" "}
          {entry.reminder.title}
        </p>
      )}
      {entry.unsure && (
        <div className="rounded-lg bg-white/[0.06] p-3">
          <p className="font-medium text-strong">Not certain</p>
          <p className="mt-1">{entry.unsure}</p>
        </div>
      )}
      {entry.sources.length > 0 && (
        <ul aria-label="Where it's from" className="text-12 text-muted">
          {entry.sources.map((source) => (
            <li key={`${source.label} ${source.url}`}>
              {source.url ? (
                <a
                  href={source.url}
                  target="_blank"
                  rel="noreferrer"
                  className="underline underline-offset-2 hover:text-normal"
                >
                  {source.label}
                </a>
              ) : (
                source.label
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** One question with everything found so far. It only goes away when it's closed here. */
export function LookupDialog({
  lookup,
  onClose,
}: {
  lookup: LookupSchema;
  onClose: () => void;
}) {
  const refresh = useRefreshLookups();
  const { invalidateAll: refreshTasks } = useTaskCacheHelpers();
  const [more, setMore] = useState("");
  const path = { lookup_id: lookup.id };
  const failed = (error: unknown) => {
    toast.error(errorDetail(error, "Couldn't save it"));
    void refresh();
  };
  const update = useMutation({
    ...updateLookupMutation({ client }),
    onSuccess: refresh,
    onError: failed,
  });
  const ask = useMutation({
    ...followUpLookupMutation({ client }),
    onSuccess: () => {
      setMore("");
      onClose();
      toast.success("Claude looks it up tonight");
      return refresh();
    },
    onError: failed,
  });
  const makeTask = useMutation({
    ...makeLookupATaskMutation({ client }),
    onSuccess: ({ task_title }) => {
      onClose();
      toast.success(`"${task_title}" is in your tasks`);
      refreshTasks();
      return refresh();
    },
    onError: failed,
  });
  const close = () =>
    update.mutate(
      { path, body: { closed: true } },
      {
        onSuccess: () => {
          onClose();
          toast.success("Moved to earlier questions", {
            action: {
              label: "Undo",
              onClick: () => update.mutate({ path, body: { closed: false } }),
            },
          });
        },
      },
    );
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const text = more.trim();
    if (text && !ask.isPending) ask.mutate({ path, body: { text } });
  };
  const pending = update.isPending || ask.isPending || makeTask.isPending;
  const { state } = lookup;
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="flex max-h-[85dvh] max-w-2xl flex-col">
        <DialogHeader>
          <DialogTitle className="wrap-anywhere">{lookup.question}</DialogTitle>
          <DialogDescription>
            {state === "waiting"
              ? "Claude looks it up tonight."
              : state === "stuck"
                ? "Looked for three nights in a row. Say where it might be, or let it go."
                : `Asked ${format(lookup.created_at, "d MMMM yyyy")}`}
          </DialogDescription>
        </DialogHeader>
        <div className="-mx-1 flex min-h-0 flex-col gap-4 overflow-y-auto overscroll-contain px-1">
          {lookup.entries
            .filter((_, i) => i > 0)
            .map((entry) => (
              <Entry key={`${entry.kind} ${+entry.at}`} entry={entry} />
            ))}
        </div>
        <form onSubmit={submit} className="flex gap-2">
          <TextInput
            aria-label="Ask more"
            placeholder={
              state === "stuck" ? "It might be in…" : "Ask more about this"
            }
            value={more}
            maxLength={1000}
            onChange={(e) => setMore(e.target.value)}
          />
          <SoftButton
            type="submit"
            size="default"
            disabled={pending || !more.trim()}
          >
            Look it up
          </SoftButton>
        </form>
        <div className="flex flex-wrap items-center gap-1.5">
          {state === "closed" ? (
            <SoftButton
              size="default"
              disabled={pending}
              onClick={() => {
                update.mutate({ path, body: { closed: false } });
                onClose();
              }}
            >
              Put back on Today
            </SoftButton>
          ) : (
            <>
              <PrimaryButton disabled={pending} onClick={close}>
                {state === "answered" ? "Done with this" : "Let it go"}
              </PrimaryButton>
              <SoftButton
                size="default"
                disabled={pending}
                onClick={() => makeTask.mutate({ path })}
              >
                Make it a task
              </SoftButton>
              {state === "stuck" && (
                <QuietButton
                  disabled={pending}
                  onClick={() =>
                    update.mutate(
                      { path, body: { again: true } },
                      { onSuccess: onClose },
                    )
                  }
                >
                  Keep looking
                </QuietButton>
              )}
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** Every question that was closed, with its answer, found by any word in it. */
export function EarlierLookupsDialog({
  onOpen,
  onClose,
}: {
  onOpen: (lookup: LookupSchema) => void;
  onClose: () => void;
}) {
  const [text, setText] = useState("");
  const search = useDeferredValue(text.trim());
  const { data, isError } = useQuery({
    ...listClosedLookupsOptions({
      client,
      query: search ? { search } : undefined,
    }),
    placeholderData: keepPreviousData,
  });
  const items = data?.items ?? [];
  const hidden = (data?.total_count ?? 0) - items.length;
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        aria-describedby={undefined}
        className="flex max-h-[85dvh] max-w-2xl flex-col"
      >
        <DialogHeader>
          <DialogTitle>Earlier questions</DialogTitle>
        </DialogHeader>
        <SearchInput
          aria-label="Search earlier questions"
          placeholder="Search questions and answers"
          value={text}
          maxLength={200}
          onChange={(e) => setText(e.target.value)}
        />
        <div className="-mx-2 flex min-h-0 flex-col overflow-y-auto overscroll-contain">
          {items.map((lookup) => (
            <button
              key={lookup.id}
              type="button"
              onClick={() => onOpen(lookup)}
              className={ROW_STYLE}
            >
              <span className="min-w-0 flex-1 wrap-anywhere">
                <span className="block text-14 text-strong">
                  {lookup.question}
                </span>
                <span className="mt-0.5 line-clamp-2 text-13 text-muted">
                  {latestAnswer(lookup)?.text ?? "Never answered"}
                </span>
              </span>
              <span className="shrink-0 type-caption text-muted">
                {format(lookup.created_at, "d MMM yyyy")}
              </span>
            </button>
          ))}
          {data && items.length === 0 && (
            <p className="px-2 text-13 text-muted">
              {search ? "Nothing with those words." : "Nothing here yet."}
            </p>
          )}
          {isError && (
            <p className="px-2 text-13 text-muted">Couldn't load them.</p>
          )}
          {hidden > 0 && (
            <p className="px-2 pt-2 text-12 text-muted">
              {hidden} more. Search to find them.
            </p>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
