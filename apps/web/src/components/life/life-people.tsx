import {
  forgetMemoryPersonMutation,
  getMemoryPersonOptions,
  getMemoryPersonQueryKey,
  listMemoryPeopleOptions,
  listMemoryPeopleQueryKey,
  type PersonBrief,
  type PersonDossier,
  updateMemoryPersonMutation,
} from "@bessel/client";
import { Spinner } from "@bessel/ui/components/spinner";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { ArrowLeft, ChevronRight, Pencil, Trash2, Users } from "lucide-react";
import { type FormEvent, type ReactNode, useState } from "react";
import { toast } from "sonner";
import { ConfirmDeleteDialog } from "@/components/confirm-delete-dialog";
import {
  EmptyState,
  IconButton,
  Notice,
  Panel,
  PrimaryButton,
  QuietButton,
  SearchInput,
  SectionLabel,
  TextInput,
} from "@/components/ui-kit";
import { errorDetail } from "@/lib/api-error";
import { client } from "@/lib/client";
import { fromApiDate } from "@/lib/local-day";
import { EventList } from "./event-list";
import { birthdayText } from "./life-events";

const names = (person: PersonBrief) => [person.name, ...person.aliases];

function PersonForm({
  person,
  onDone,
}: {
  person: PersonBrief;
  onDone: () => void;
}) {
  const queryClient = useQueryClient();
  const [name, setName] = useState(person.name);
  const [aliases, setAliases] = useState(person.aliases.join(", "));
  const [relation, setRelation] = useState(person.relation ?? "");
  const save = useMutation({
    ...updateMemoryPersonMutation({ client }),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: listMemoryPeopleQueryKey({ client }),
        }),
        queryClient.invalidateQueries({
          queryKey: getMemoryPersonQueryKey({
            client,
            path: { person_id: person.id },
          }),
        }),
      ]);
      onDone();
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate({
      path: { person_id: person.id },
      body: {
        name: name.trim(),
        aliases: aliases
          .split(",")
          .map((alias) => alias.trim())
          .filter(Boolean),
        relation: relation.trim() || null,
      },
    });
  };
  const field = "flex flex-col gap-1 text-12 text-white/50";
  return (
    <form onSubmit={submit} className="flex flex-col gap-3">
      <label className={field}>
        Name
        <TextInput value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <label className={field}>
        Also called, separated by commas
        <TextInput
          value={aliases}
          onChange={(e) => setAliases(e.target.value)}
        />
      </label>
      <label className={field}>
        Who they are to you
        <TextInput
          value={relation}
          maxLength={300}
          onChange={(e) => setRelation(e.target.value)}
        />
      </label>
      {save.isError && (
        <Notice tone="danger">
          {errorDetail(save.error, "Couldn't save the changes")}
        </Notice>
      )}
      <div className="flex justify-end gap-2">
        <QuietButton onClick={onDone}>Cancel</QuietButton>
        <PrimaryButton
          type="submit"
          size="sm"
          disabled={!name.trim() || save.isPending}
        >
          Save
        </PrimaryButton>
      </div>
    </form>
  );
}

function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title}>
      <SectionLabel>{title}</SectionLabel>
      {children}
    </section>
  );
}

function Facts({ facts }: { facts: PersonDossier["facts"] }) {
  return (
    <Panel>
      {facts.map((fact) => (
        <div key={fact.id} className="flex items-center gap-4 px-4 py-3">
          <span className="w-36 shrink-0 break-words text-12 text-white/45">
            {fact.attribute}
          </span>
          <p className="min-w-0 flex-1 break-words text-13 text-white/80">
            {fact.statement}
            {fact.status === "hypothesis" && (
              <span className="ml-2 text-12 text-white/40">Guess</span>
            )}
          </p>
        </div>
      ))}
    </Panel>
  );
}

function Person({ id, onBack }: { id: string; onBack: () => void }) {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const { data, isError } = useQuery(
    getMemoryPersonOptions({ client, path: { person_id: id } }),
  );
  const forget = useMutation({
    ...forgetMemoryPersonMutation({ client }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: listMemoryPeopleQueryKey({ client }),
      });
      onBack();
    },
    onError: () => toast.error("Couldn't remove them"),
  });
  const person = data?.person;
  const about = data?.facts.filter((fact) => !fact.mentioned) ?? [];
  const mentions = data?.facts.filter((fact) => fact.mentioned) ?? [];
  const card = data?.contact;

  return (
    <div className="flex flex-col gap-5">
      <QuietButton onClick={onBack} className="-ml-2.5 self-start">
        <ArrowLeft />
        Everyone
      </QuietButton>
      {isError ? (
        <Notice tone="danger">Couldn't load what Claude knows.</Notice>
      ) : !data || !person ? (
        <Spinner className="mx-auto my-10 size-5 text-white/50" />
      ) : (
        <>
          {editing ? (
            <PersonForm person={person} onDone={() => setEditing(false)} />
          ) : (
            <header className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h3 className="type-heading text-white/90">
                  {person.name}
                  {person.aliases.length > 0 && (
                    <span className="ml-2 text-13 font-normal text-white/45">
                      {person.aliases.join(", ")}
                    </span>
                  )}
                </h3>
                {person.relation && (
                  <p className="text-13 text-white/55">{person.relation}</p>
                )}
              </div>
              <div className="flex shrink-0 gap-1">
                <IconButton
                  title="Edit"
                  aria-label={`Edit ${person.name}`}
                  onClick={() => setEditing(true)}
                >
                  <Pencil />
                </IconButton>
                <IconButton
                  destructive
                  title="Remove"
                  aria-label={`Remove ${person.name}`}
                  onClick={() => setConfirming(true)}
                >
                  <Trash2 />
                </IconButton>
              </div>
            </header>
          )}
          {card && (
            <p className="text-12 text-white/50">
              {[
                card.organization,
                ...card.phones,
                ...card.emails,
                card.birthday && `Birthday ${birthdayText(card.birthday)}`,
              ]
                .filter(Boolean)
                .join(" - ") || "In your contacts"}
            </p>
          )}
          {about.length > 0 && (
            <Part title="What Claude knows">
              <Facts facts={about} />
            </Part>
          )}
          {data.timeline.length > 0 && <EventList events={data.timeline} />}
          {data.moments.length > 0 && (
            <Part title="In your calendar and log">
              <Panel>
                {data.moments.map((moment, i) => (
                  <div
                    // biome-ignore lint/suspicious/noArrayIndexKey: moments have no id, and two can be alike
                    key={i}
                    className="flex items-center gap-4 px-4 py-2.5"
                  >
                    <span className="w-28 shrink-0 text-12 text-white/45 tabular-nums">
                      {format(fromApiDate(moment.on), "EEE d MMM")}
                    </span>
                    <p className="min-w-0 flex-1 break-words text-13 text-white/80">
                      {moment.title}
                      {moment.note && (
                        <span className="text-white/50"> - {moment.note}</span>
                      )}
                    </p>
                  </div>
                ))}
              </Panel>
            </Part>
          )}
          {mentions.length > 0 && (
            <Part title="Also mentioned in">
              <Facts facts={mentions} />
            </Part>
          )}
          <ConfirmDeleteDialog
            open={confirming}
            onOpenChange={setConfirming}
            title={`Remove ${person.name}?`}
            description="They leave the list of people. Facts and events about them stay until you forget those too."
            confirmLabel="Remove"
            pendingLabel="Removing..."
            isPending={forget.isPending}
            onConfirm={() => forget.mutate({ path: { person_id: id } })}
          />
        </>
      )}
    </div>
  );
}

export function LifePeople() {
  const [open, setOpen] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const { data, isLoading, isError } = useQuery(
    listMemoryPeopleOptions({ client }),
  );
  if (open) return <Person id={open} onBack={() => setOpen(null)} />;

  const wanted = search.trim().toLocaleLowerCase();
  const people = (data?.people ?? []).filter((person) =>
    names(person).some((name) => name.toLocaleLowerCase().includes(wanted)),
  );
  return (
    <div className="flex flex-col gap-4">
      <SearchInput
        aria-label="Search people"
        placeholder="Search"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />
      {isLoading ? (
        <Spinner className="mx-auto my-10 size-5 text-white/50" />
      ) : isError ? (
        <Notice tone="danger">Couldn't load the people.</Notice>
      ) : people.length ? (
        <Panel>
          {people.map((person) => (
            <button
              key={person.id}
              type="button"
              onClick={() => setOpen(person.id)}
              className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors duration-150 hover:bg-white/[0.03]"
            >
              <span className="min-w-0 flex-1">
                <span className="block truncate text-13 text-white/85">
                  {person.name}
                </span>
                {person.relation && (
                  <span className="block truncate text-12 text-white/50">
                    {person.relation}
                  </span>
                )}
              </span>
              <ChevronRight className="size-3.5 shrink-0 text-white/30" />
            </button>
          ))}
        </Panel>
      ) : (
        <EmptyState
          icon={<Users />}
          title={wanted ? "Nobody by that name" : "Nobody here yet"}
        >
          {!wanted && "Tell Claude about someone and they show up here."}
        </EmptyState>
      )}
    </div>
  );
}
