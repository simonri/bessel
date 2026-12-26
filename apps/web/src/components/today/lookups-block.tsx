import {
  askLookupMutation,
  type LookupSchema,
  listLookupsOptions,
  listMemoryEventsQueryKey,
  saveMemoryEventMutation,
  updateLookupMutation,
} from "@bessel/client";
import { ROW_STYLE } from "@bessel/ui/lib/control-style";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronRight } from "lucide-react";
import { type FormEvent, useState } from "react";
import { toast } from "sonner";
import { useOpenPage } from "@/components/open-page-context";
import {
  Badge,
  Card,
  CardList,
  QuietButton,
  SoftButton,
  TextInput,
} from "@/components/ui-kit";
import { errorDetail } from "@/lib/api-error";
import { client } from "@/lib/client";
import { apiDate, useLocalDay } from "@/lib/local-day";
import {
  EarlierLookupsDialog,
  LookupDialog,
  latestAnswer,
  useRefreshLookups,
} from "./lookup-dialogs";

const SHOWN = 3;

function Row({ lookup, onOpen }: { lookup: LookupSchema; onOpen: () => void }) {
  const waiting = lookup.state === "waiting";
  return (
    <button type="button" onClick={onOpen} className={ROW_STYLE}>
      <span className="min-w-0 flex-1 wrap-anywhere">
        <span className="block text-14 text-strong">{lookup.question}</span>
        <span className="mt-0.5 line-clamp-2 text-13 text-muted">
          {!waiting
            ? latestAnswer(lookup)?.text
            : lookup.tries > 0
              ? "Not found yet - Claude tries again tonight"
              : "Claude looks it up tonight"}
        </span>
      </span>
      {lookup.state === "stuck" ? (
        <Badge>Not found</Badge>
      ) : (
        lookup.new && <Badge tone="success">New answer</Badge>
      )}
      <ChevronRight className="size-4 shrink-0 text-faint" />
    </button>
  );
}

/**
 * One line for whatever is on your mind: something Claude finds out overnight,
 * or something that happened today. Answers stay here until they're closed.
 */
export function LookupsBlock() {
  const queryClient = useQueryClient();
  const openPage = useOpenPage();
  const today = useLocalDay();
  const refresh = useRefreshLookups();
  const [text, setText] = useState("");
  const [all, setAll] = useState(false);
  const [earlier, setEarlier] = useState<LookupSchema | null>(null);
  const [searching, setSearching] = useState(false);
  const [opened, setOpened] = useState<LookupSchema | null>(null);
  const { data, isError } = useQuery({
    ...listLookupsOptions({ client }),
    refetchInterval: 5 * 60_000,
    refetchOnWindowFocus: "always",
  });
  const ask = useMutation({
    ...askLookupMutation({ client }),
    onSuccess: (asked) => {
      setText("");
      setEarlier(asked.earlier);
      return refresh();
    },
    onError: (error) =>
      toast.error(errorDetail(error, "Couldn't save your question")),
  });
  const save = useMutation({
    ...saveMemoryEventMutation({ client }),
    onSuccess: () => {
      setText("");
      void queryClient.invalidateQueries({
        queryKey: listMemoryEventsQueryKey({ client }),
      });
      toast("Added to your timeline as private", {
        action: { label: "Open Life", onClick: () => openPage("life") },
      });
    },
    onError: () => toast.error("Couldn't save it"),
  });
  const { mutate: update } = useMutation({
    ...updateLookupMutation({ client }),
    onSuccess: refresh,
  });
  const line = text.trim();
  const busy = ask.isPending || save.isPending;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (line && !busy) ask.mutate({ body: { text: line } });
  };
  const open = (lookup: LookupSchema) => {
    setOpened(lookup);
    if (lookup.new)
      update({ path: { lookup_id: lookup.id }, body: { seen: true } });
  };
  const lookups = data?.open ?? [];
  // New answers are never behind "Show all".
  const shown = all
    ? lookups
    : lookups.slice(
        0,
        Math.max(SHOWN, lookups.filter((lookup) => lookup.new).length),
      );
  return (
    <Card
      title="On your mind"
      action={
        (data?.closed ?? 0) > 0 && (
          <QuietButton className="-mr-2.5" onClick={() => setSearching(true)}>
            Earlier questions
          </QuietButton>
        )
      }
    >
      <form onSubmit={submit} className="flex flex-wrap gap-2">
        <TextInput
          aria-label="On your mind"
          placeholder="What do you wonder, or what happened today?"
          className="min-w-0 basis-64 grow"
          value={text}
          maxLength={1000}
          onChange={(e) => setText(e.target.value)}
        />
        <SoftButton type="submit" size="default" disabled={!line || busy}>
          Look it up
        </SoftButton>
        <QuietButton
          size="default"
          disabled={!line || line.length > 300 || busy}
          onClick={() =>
            save.mutate({
              body: {
                title: line,
                happened_on: apiDate(today),
                sensitivity: "private",
              },
            })
          }
        >
          Add to Life
        </QuietButton>
      </form>
      {earlier && (
        <div
          role="status"
          className="mt-3 flex items-center justify-between gap-3 rounded-lg bg-white/[0.06] py-2 pr-1 pl-3 text-13 text-normal"
        >
          <span className="min-w-0 wrap-anywhere">
            You asked something like this before: {earlier.question}
          </span>
          <QuietButton
            onClick={() => {
              open(earlier);
              setEarlier(null);
            }}
          >
            Show the answer
          </QuietButton>
        </div>
      )}
      {isError && !data && (
        <p className="mt-3 text-13 text-muted">Couldn't load your questions.</p>
      )}
      {shown.length > 0 && (
        <div className="mt-4">
          <CardList as="div">
            {shown.map((lookup) => (
              <Row
                key={lookup.id}
                lookup={lookup}
                onOpen={() => open(lookup)}
              />
            ))}
            {shown.length < lookups.length && (
              <button
                type="button"
                onClick={() => setAll(true)}
                className={`${ROW_STYLE} text-soft`}
              >
                Show all {lookups.length}
              </button>
            )}
          </CardList>
        </div>
      )}
      {searching && (
        <EarlierLookupsDialog
          onOpen={(lookup) => {
            setSearching(false);
            open(lookup);
          }}
          onClose={() => setSearching(false)}
        />
      )}
      {opened && (
        <LookupDialog
          key={opened.id}
          lookup={lookups.find((lookup) => lookup.id === opened.id) ?? opened}
          onClose={() => setOpened(null)}
        />
      )}
    </Card>
  );
}
