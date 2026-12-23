import {
  type EventBrief,
  forgetMemoryEventMutation,
  forgetMemoryPersonMutation,
  getMemoryPersonOptions,
  getMemoryPersonQueryKey,
  listMemoryEventsQueryKey,
  listMemoryPeopleQueryKey,
  type PersonDetail,
  type PersonDossier,
} from "@bessel/client";
import { Spinner } from "@bessel/ui/components/spinner";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { format, parseISO } from "date-fns";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { Fragment, type ReactNode, useState } from "react";
import { toast } from "sonner";
import { ConfirmDeleteDialog } from "@/components/confirm-delete-dialog";
import {
  Card,
  IconButton,
  Notice,
  Panel,
  SectionLabel,
  SoftButton,
} from "@/components/ui-kit";
import { client } from "@/lib/client";
import { fromApiDate, useLocalDay } from "@/lib/local-day";
import { EventDialog } from "./event-dialog";
import { EventList, TheirLife } from "./event-list";
import { birthdayText, socialUrl } from "./life-events";
import { PersonForm } from "./person-form";

function Part({
  title,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section aria-label={title}>
      <SectionLabel action={action}>{title}</SectionLabel>
      {children}
    </section>
  );
}

function Facts({ facts }: { facts: PersonDossier["facts"] }) {
  return (
    <Panel>
      {facts.map((fact) => (
        <div key={fact.id} className="flex items-center gap-4 px-4 py-3">
          <span className="w-36 shrink-0 break-words text-12 text-white/50">
            {fact.attribute}
          </span>
          <p className="min-w-0 flex-1 break-words text-13 text-white/80">
            {fact.statement}
            {fact.status === "hypothesis" && (
              <span className="ml-2 text-12 text-white/50">Guess</span>
            )}
          </p>
        </div>
      ))}
    </Panel>
  );
}

function Accounts({ socials }: { socials: PersonDetail["socials"] }) {
  return (
    <ul className="flex flex-col gap-0.5">
      {socials.map((social) => {
        const url = socialUrl({
          platform: social.platform,
          handle: social.handle ?? null,
          url: social.url ?? null,
        });
        const name = social.handle ? `@${social.handle}` : (social.url ?? "");
        return (
          <li key={`${social.platform}-${name}-${social.note}`}>
            {social.platform}{" "}
            {url ? (
              <a
                href={url}
                target="_blank"
                rel="noreferrer"
                className="text-white/90 hover:text-primary-300 hover:underline"
              >
                {name}
              </a>
            ) : (
              name
            )}
            {social.note && (
              <span className="text-white/50"> - {social.note}</span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function PersonCard({
  person,
  contact,
}: {
  person: PersonDetail;
  contact: PersonDossier["contact"];
}) {
  const today = parseISO(useLocalDay());
  const birthday = person.birthday ?? contact?.birthday;
  const rows: [string, ReactNode][] = [];
  if (birthday) rows.push(["Birthday", birthdayText(birthday, today)]);
  if (person.lives_in) rows.push(["Lives in", person.lives_in]);
  if (person.socials.length)
    rows.push(["Social media", <Accounts key="s" socials={person.socials} />]);
  if (contact?.organization) rows.push(["Works at", contact.organization]);
  if (contact?.phones.length) rows.push(["Phone", contact.phones.join(", ")]);
  if (contact?.emails.length) rows.push(["Email", contact.emails.join(", ")]);
  if (!rows.length) return null;
  return (
    <Card>
      <dl className="grid grid-cols-[7rem_1fr] gap-x-4 gap-y-2 text-13">
        {rows.map(([label, value]) => (
          <Fragment key={label}>
            <dt className="text-12 leading-5 text-white/50">{label}</dt>
            <dd className="min-w-0 break-words text-white/80">{value}</dd>
          </Fragment>
        ))}
      </dl>
    </Card>
  );
}

type Editing = { event: EventBrief | null; theirs: boolean };

/** Everything known about one person: their card, their own life, and what they and the user share. */
export function LifePerson({
  id,
  inContact = false,
  onRemoved,
}: {
  id: string;
  /** Under their contact card, which already has the name, phone and email. */
  inContact?: boolean;
  onRemoved: () => void;
}) {
  const queryClient = useQueryClient();
  const [editingCard, setEditingCard] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [forgetting, setForgetting] = useState<EventBrief | null>(null);
  const { data, isError } = useQuery(
    getMemoryPersonOptions({ client, path: { person_id: id } }),
  );
  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({
        queryKey: getMemoryPersonQueryKey({ client, path: { person_id: id } }),
      }),
      queryClient.invalidateQueries({
        queryKey: listMemoryEventsQueryKey({ client }),
      }),
    ]);
  const forgetEvent = useMutation({
    ...forgetMemoryEventMutation({ client }),
    onSuccess: () => {
      setForgetting(null);
      return refresh();
    },
    onError: () => toast.error("Couldn't forget it"),
  });
  const remove = useMutation({
    ...forgetMemoryPersonMutation({ client }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: listMemoryPeopleQueryKey({ client }),
      });
      onRemoved();
    },
    onError: () => toast.error("Couldn't remove them"),
  });
  const person = data?.person;
  const about = data?.facts.filter((fact) => !fact.mentioned) ?? [];
  const mentions = data?.facts.filter((fact) => fact.mentioned) ?? [];

  return (
    <div className="flex flex-col gap-5">
      {isError ? (
        <Notice tone="danger">Couldn't load what Claude knows.</Notice>
      ) : !data || !person ? (
        <Spinner className="mx-auto my-10 size-5 text-white/50" />
      ) : (
        <>
          {editingCard ? (
            <PersonForm person={person} onDone={() => setEditingCard(false)} />
          ) : (
            <>
              <header className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="type-heading text-white/90">
                    {inContact ? "In your life" : person.name}
                    {person.aliases.length > 0 && (
                      <span className="ml-2 text-13 font-normal text-white/50">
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
                    onClick={() => setEditingCard(true)}
                  >
                    <Pencil />
                  </IconButton>
                  <IconButton
                    destructive
                    title="Remove"
                    aria-label={`Remove ${person.name}`}
                    onClick={() => setRemoving(true)}
                  >
                    <Trash2 />
                  </IconButton>
                </div>
              </header>
              <PersonCard
                person={person}
                contact={inContact ? null : data.contact}
              />
            </>
          )}
          <Part
            title="Their life"
            action={
              <SoftButton
                onClick={() => setEditing({ event: null, theirs: true })}
              >
                <Plus />
                Add
              </SoftButton>
            }
          >
            {data.life.length > 0 ? (
              <TheirLife
                events={data.life}
                onEdit={(event) => setEditing({ event, theirs: true })}
                onForget={setForgetting}
              />
            ) : (
              <p className="text-13 text-white/50">
                Nothing yet. Add where they were born, moved or worked, or tell
                Claude.
              </p>
            )}
          </Part>
          {data.timeline.length > 0 && (
            <Part title="You and them">
              <EventList
                events={data.timeline}
                onEdit={(event) => setEditing({ event, theirs: false })}
                onForget={setForgetting}
              />
            </Part>
          )}
          {about.length > 0 && (
            <Part title="What Claude knows">
              <Facts facts={about} />
            </Part>
          )}
          {data.moments.length > 0 && (
            <Part title="In your calendar and log">
              <Panel>
                {data.moments.map((moment, i) => (
                  <div
                    // biome-ignore lint/suspicious/noArrayIndexKey: moments have no id, and two can be alike
                    key={i}
                    className="flex items-center gap-4 px-4 py-3"
                  >
                    <span className="w-32 shrink-0 text-12 text-white/50 tabular-nums">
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
          <EventDialog
            open={editing !== null}
            event={editing?.event ?? null}
            about={editing?.theirs ? person.name : null}
            onClose={() => setEditing(null)}
            onSaved={() => void refresh()}
          />
          <ConfirmDeleteDialog
            open={forgetting !== null}
            onOpenChange={(open) => !open && setForgetting(null)}
            title="Forget this event?"
            description={`Claude will no longer know about "${forgetting?.title}".`}
            confirmLabel="Forget it"
            pendingLabel="Forgetting..."
            isPending={forgetEvent.isPending}
            onConfirm={() =>
              forgetting &&
              forgetEvent.mutate({ path: { event_id: forgetting.id } })
            }
          />
          <ConfirmDeleteDialog
            open={removing}
            onOpenChange={setRemoving}
            title={`Remove ${person.name}?`}
            description="Their card and their own life go away. What you did together and facts about them stay until you forget those too."
            confirmLabel="Remove"
            pendingLabel="Removing..."
            isPending={remove.isPending}
            onConfirm={() => remove.mutate({ path: { person_id: id } })}
          />
        </>
      )}
    </div>
  );
}
