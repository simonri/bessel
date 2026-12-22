import { listMemoryPeopleOptions, type PersonBrief } from "@bessel/client";
import { Spinner } from "@bessel/ui/components/spinner";
import { useQuery } from "@tanstack/react-query";
import { ChevronRight, Users } from "lucide-react";
import { useState } from "react";
import { EmptyState, Notice, Panel, SearchInput } from "@/components/ui-kit";
import { client } from "@/lib/client";
import { LifePerson } from "./life-person";

const names = (person: PersonBrief) => [person.name, ...person.aliases];

export function LifePeople() {
  const [open, setOpen] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const { data, isLoading, isError } = useQuery(
    listMemoryPeopleOptions({ client }),
  );
  if (open) return <LifePerson id={open} onBack={() => setOpen(null)} />;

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
