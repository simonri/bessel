import {
  askLookupMutation,
  type LookupSchema,
  listLookupsOptions,
  updateLookupMutation,
} from "@bessel/client";
import { ROW_STYLE } from "@bessel/ui/lib/control-style";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ChevronRight, Moon } from "lucide-react";
import { type FormEvent, useState } from "react";
import { toast } from "sonner";
import { CompleteCheck } from "@/components/tasks/complete-check";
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
import { cn } from "@/lib/utils";
import {
  EarlierLookupsDialog,
  LookupDialog,
  latestAnswer,
  useCloseLookup,
  useRefreshLookups,
} from "./lookup-dialogs";

const SHOWN = 3;

const badge = (lookup: LookupSchema) => {
  if (lookup.state === "stuck") return <Badge>Needs you</Badge>;
  if (!lookup.new) return null;
  return (
    <Badge tone="success">
      {latestAnswer(lookup)?.done ? "Dealt with" : "New answer"}
    </Badge>
  );
};

function Row({
  lookup,
  onOpen,
  onClose,
}: {
  lookup: LookupSchema;
  onOpen: () => void;
  onClose: () => void;
}) {
  const waiting = lookup.state === "waiting";
  return (
    <div className="flex items-center gap-3 pl-2">
      {waiting ? (
        <Moon aria-hidden className="size-[18px] shrink-0 p-px text-faint" />
      ) : (
        <CompleteCheck
          checked={false}
          onToggle={onClose}
          label={`Done with "${lookup.question}"`}
        />
      )}
      <button
        type="button"
        onClick={onOpen}
        className={cn(ROW_STYLE, "min-w-0 flex-1")}
      >
        <span className="min-w-0 flex-1 wrap-anywhere">
          <span className="block text-14 text-strong">{lookup.question}</span>
          <span className="mt-0.5 line-clamp-2 text-13 text-muted">
            {!waiting
              ? latestAnswer(lookup)?.text
              : lookup.tries > 0
                ? "Not found yet - Claude tries again tonight"
                : "Claude takes it tonight"}
          </span>
        </span>
        {badge(lookup)}
        <ChevronRight className="size-4 shrink-0 text-faint" />
      </button>
    </div>
  );
}

/**
 * Claude's own to-do list: whatever the user leaves here is taken in the night, a question, something to do or a
 * complaint alike. Each one says what came of it, and stays until the user ticks it off.
 */
export function LookupsBlock() {
  const { close } = useCloseLookup();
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
    onError: (error) => toast.error(errorDetail(error, "Couldn't save it")),
  });
  const { mutate: update } = useMutation({
    ...updateLookupMutation({ client }),
    onSuccess: refresh,
  });
  const line = text.trim();
  const busy = ask.isPending;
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
      title="For Claude"
      action={
        (data?.closed ?? 0) > 0 && (
          <QuietButton className="-mr-2.5" onClick={() => setSearching(true)}>
            Earlier
          </QuietButton>
        )
      }
    >
      <form onSubmit={submit} className="flex flex-wrap gap-2">
        <TextInput
          aria-label="Leave something for Claude"
          placeholder="A question, something to do, or what annoys you"
          className="min-w-0 basis-64 grow"
          value={text}
          maxLength={1000}
          onChange={(e) => setText(e.target.value)}
        />
        <SoftButton type="submit" size="default" disabled={!line || busy}>
          Hand over
        </SoftButton>
      </form>
      {earlier && (
        <div
          role="status"
          className="mt-3 flex items-center justify-between gap-3 rounded-lg bg-white/[0.06] py-2 pr-1 pl-3 text-13 text-normal"
        >
          <span className="min-w-0 wrap-anywhere">
            You left something like this before: {earlier.question}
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
        <p className="mt-3 text-13 text-muted">Couldn't load what you left.</p>
      )}
      {data && lookups.length === 0 && (
        <p className="mt-3 text-13 text-muted">
          Claude takes it tonight and answers here. Like "When does my phone
          plan's low price end?" or "The morning report is too long."
        </p>
      )}
      {shown.length > 0 && (
        <div className="mt-4">
          <CardList as="div">
            {shown.map((lookup) => (
              <Row
                key={lookup.id}
                lookup={lookup}
                onOpen={() => open(lookup)}
                onClose={() => close(lookup)}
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
