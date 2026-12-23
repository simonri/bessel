import type {
  ContactMethodSchema,
  ContactSchema,
  ContactSourceSchema,
  PersonBrief,
} from "@bessel/client";
import { listMemoryPeopleOptions } from "@bessel/client";
import { Spinner } from "@bessel/ui/components/spinner";
import { useQuery } from "@tanstack/react-query";
import { formatDistanceToNow, parseISO } from "date-fns";
import {
  ArrowLeft,
  Cake,
  CalendarHeart,
  Camera,
  ExternalLink,
  Globe,
  Mail,
  MapPin,
  Pencil,
  Phone,
  Plus,
  RefreshCw,
  StickyNote,
  Users,
} from "lucide-react";
import { useMemo, useState } from "react";
import { ConfirmDeleteDialog } from "@/components/confirm-delete-dialog";
import { ConnectInSettings } from "@/components/connect-in-settings";
import { LifePerson } from "@/components/life/life-person";
import {
  IconButton,
  PrimaryButton,
  QuietButton,
  SearchInput,
  SoftButton,
} from "@/components/ui-kit";
import { client } from "@/lib/client";
import { useLocalDay } from "@/lib/local-day";
import { cn } from "@/lib/utils";
import { ContactEditor } from "./contact-editor";
import {
  ageOf,
  describeBirthday,
  groupByLetter,
  initials,
  mapsUrl,
  matchesContact,
  telUrl,
} from "./contact-meta";
import { photoForUpload } from "./contact-photo";
import { Section } from "./contact-section";
import { ContactTags } from "./contact-tags";
import { useContacts } from "./use-contacts";

/** One row of the list: an address book entry, someone in the user's life, or both in one. */
interface Row {
  id: string;
  display_name: string;
  contact: ContactSchema | null;
  person: PersonBrief | null;
}

/** Everyone once, by name: people linked to a contact share its row. */
export function peopleRows(
  contacts: readonly ContactSchema[],
  people: readonly PersonBrief[],
): Row[] {
  const known = new Set(contacts.map((c) => c.id));
  const byContact = new Map(
    people.flatMap((p) =>
      p.contact_id && known.has(p.contact_id) ? [[p.contact_id, p]] : [],
    ),
  );
  return [
    ...contacts.map((contact) => ({
      id: contact.id,
      display_name: contact.display_name,
      contact,
      person: byContact.get(contact.id) ?? null,
    })),
    ...people
      .filter((p) => !p.contact_id || !known.has(p.contact_id))
      .map((person) => ({
        id: person.id,
        display_name: person.name,
        contact: null,
        person,
      })),
  ].sort((a, b) =>
    a.display_name && b.display_name
      ? a.display_name.localeCompare(b.display_name, "sv")
      : Number(!a.display_name) - Number(!b.display_name),
  );
}

/** Who they are to the user, else where they work or their number. */
function subtitleOf({ contact, person }: Row): string | null {
  return (
    person?.relation ??
    contact?.organization ??
    contact?.phones[0]?.display ??
    null
  );
}

function matchesRow({ contact, person }: Row, query: string): boolean {
  const wanted = query.trim().toLocaleLowerCase();
  const names = person
    ? [person.name, ...person.aliases, person.relation ?? ""]
    : [];
  return (
    (contact !== null && matchesContact(contact, query)) ||
    names.some((name) => name.toLocaleLowerCase().includes(wanted))
  );
}

/** The list filter: everyone, those Claude knows as part of the user's life, or one tag. */
type Filter = { kind: "all" } | { kind: "life" } | { kind: "tag"; tag: string };

function hue(name: string): number {
  let h = 0;
  for (const char of name) h = (h * 31 + char.charCodeAt(0)) % 360;
  return h;
}

function ListAge({
  birthday,
  today,
}: {
  birthday: ContactSchema["birthday"];
  /** The local day, "yyyy-mm-dd". */
  today: string;
}) {
  const age = ageOf(birthday, parseISO(today));
  if (age === null) return null;
  return (
    <span
      title={`${age} years old`}
      className="shrink-0 text-11 text-white/35 tabular-nums"
    >
      {age}
    </span>
  );
}

function Avatar({
  contact,
  size,
}: {
  contact: Pick<ContactSchema, "display_name" | "photo_url">;
  size: "sm" | "lg";
}) {
  const box = size === "lg" ? "size-20 text-2xl" : "size-8 text-12";
  if (contact.photo_url) {
    return (
      <img
        src={contact.photo_url}
        alt=""
        referrerPolicy="no-referrer"
        className={cn(box, "shrink-0 rounded-full object-cover")}
      />
    );
  }
  const h = hue(contact.display_name);
  return (
    <span
      aria-hidden
      className={cn(
        box,
        "flex shrink-0 items-center justify-center rounded-full font-semibold",
      )}
      style={{
        backgroundColor: `oklch(0.42 0.06 ${h})`,
        color: `oklch(0.92 0.04 ${h})`,
      }}
    >
      {initials(contact.display_name)}
    </span>
  );
}

function MethodRows({
  methods,
  href,
}: {
  methods: ContactMethodSchema[];
  href: (value: string) => string;
}) {
  return (
    <ul className="flex flex-col gap-1">
      {methods.map((m) => (
        <li
          key={`${m.label}-${m.value}`}
          className="flex flex-wrap items-baseline gap-x-2"
        >
          <a
            href={href(m.value)}
            target={href(m.value).startsWith("http") ? "_blank" : undefined}
            rel="noreferrer"
            className="min-w-0 break-words text-13 text-white/85 hover:text-primary-300 hover:underline"
          >
            {m.display}
          </a>
          {m.label && (
            <span className="min-w-0 text-11 text-white/35">{m.label}</span>
          )}
        </li>
      ))}
    </ul>
  );
}

/** The big avatar; picking an image replaces the photo in Google when the address book can be edited. */
function PhotoPicker({
  contact,
  busy,
  onPick,
}: {
  contact: ContactSchema;
  busy: boolean;
  onPick: (file: File) => void;
}) {
  return (
    <label className="group relative cursor-pointer rounded-full focus-within:ring-2 focus-within:ring-primary-400/50">
      <input
        type="file"
        aria-label="Change photo"
        accept="image/jpeg,image/png,image/webp,image/heic"
        disabled={busy}
        className="sr-only"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) onPick(file);
        }}
      />
      <Avatar contact={contact} size="lg" />
      <span
        className={cn(
          "absolute inset-0 flex items-center justify-center rounded-full bg-black/70 text-white/90 transition-opacity duration-150",
          busy ? "opacity-100" : "opacity-0 group-hover:opacity-100",
        )}
      >
        {busy ? <Spinner className="size-5" /> : <Camera className="size-5" />}
      </span>
    </label>
  );
}

function ContactDetail({
  contact,
  source,
  onEdit,
  onAllowEditing,
  onPhoto,
  changingPhoto,
  story,
  tags,
}: {
  contact: ContactSchema;
  source?: ContactSourceSchema;
  onEdit: () => void;
  onAllowEditing: () => void;
  onPhoto: (file: File) => void;
  changingPhoto: boolean;
  /** What Claude knows about them, when they're part of the user's life. */
  story: React.ReactNode;
  tags: React.ReactNode;
}) {
  const subtitle = [contact.job_title, contact.organization]
    .filter(Boolean)
    .join(" at ");
  const birthday = contact.birthday
    ? describeBirthday(contact.birthday, new Date())
    : null;
  const firstPhone = contact.phones[0]?.value;
  const firstEmail = contact.emails[0]?.value;
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-6 px-6 py-8">
      <header className="flex flex-col items-center gap-3 text-center">
        {source?.can_edit ? (
          <PhotoPicker
            contact={contact}
            busy={changingPhoto}
            onPick={onPhoto}
          />
        ) : (
          <Avatar contact={contact} size="lg" />
        )}
        <div>
          <h1 className="type-title text-white/95">
            {contact.display_name || "No name"}
          </h1>
          {contact.nickname && (
            <p className="text-13 text-white/50">"{contact.nickname}"</p>
          )}
          {subtitle && <p className="text-13 text-white/55">{subtitle}</p>}
        </div>
        {(firstPhone || firstEmail) && (
          <div className="flex gap-2">
            {firstPhone && (
              <a
                href={telUrl(firstPhone)}
                className="flex h-8 items-center gap-1.5 rounded-full bg-white/[0.06] px-3.5 text-12 font-medium text-white/80 ring-1 ring-white/10 hover:bg-white/[0.1]"
              >
                <Phone className="size-3.5" />
                Call
              </a>
            )}
            {firstEmail && (
              <a
                href={`mailto:${firstEmail}`}
                className="flex h-8 items-center gap-1.5 rounded-full bg-white/[0.06] px-3.5 text-12 font-medium text-white/80 ring-1 ring-white/10 hover:bg-white/[0.1]"
              >
                <Mail className="size-3.5" />
                Email
              </a>
            )}
          </div>
        )}
      </header>

      <div className="flex flex-col gap-5 rounded-2xl bg-white/[0.03] px-5 py-5 ring-1 ring-white/[0.06]">
        {contact.phones.length > 0 && (
          <Section icon={Phone} title="Phone">
            <MethodRows methods={contact.phones} href={telUrl} />
          </Section>
        )}
        {contact.emails.length > 0 && (
          <Section icon={Mail} title="Email">
            <MethodRows methods={contact.emails} href={(v) => `mailto:${v}`} />
          </Section>
        )}
        {contact.addresses.length > 0 && (
          <Section icon={MapPin} title="Address">
            <MethodRows methods={contact.addresses} href={mapsUrl} />
          </Section>
        )}
        {birthday && (
          <Section icon={Cake} title="Birthday">
            <p className="text-13 text-white/85">{birthday.date}</p>
            <p className="text-11 text-white/40">{birthday.next}</p>
          </Section>
        )}
        {contact.dates.map((d) => {
          const when = describeBirthday(d, new Date(), "years");
          return (
            <Section
              key={`${d.label}-${d.month}-${d.day}`}
              icon={CalendarHeart}
              title={d.label}
            >
              <p className="text-13 text-white/85">{when.date}</p>
              <p className="text-11 text-white/40">{when.next}</p>
            </Section>
          );
        })}
        {contact.urls.length > 0 && (
          <Section icon={Globe} title="Links">
            <MethodRows
              methods={contact.urls}
              href={(v) => (/^https?:/.test(v) ? v : `https://${v}`)}
            />
          </Section>
        )}
        {contact.notes && (
          <Section icon={StickyNote} title="Notes">
            <p className="whitespace-pre-wrap text-13 text-white/75">
              {contact.notes}
            </p>
          </Section>
        )}
        {!contact.phones.length &&
          !contact.emails.length &&
          !contact.addresses.length &&
          !birthday &&
          !contact.notes && (
            <p className="text-center text-12 text-white/40">
              Nothing more saved for this person.
            </p>
          )}
      </div>

      {story}

      {tags}

      <footer className="flex flex-col items-center gap-2 text-11 text-white/35">
        {source?.can_edit ? (
          <SoftButton size="default" onClick={onEdit}>
            <Pencil className="size-3.5" />
            Edit
          </SoftButton>
        ) : (
          source && (
            <PrimaryButton onClick={onAllowEditing}>
              <Pencil className="size-3.5" />
              Allow editing from Bessel
            </PrimaryButton>
          )
        )}
        <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1">
          {source && <span>From {source.email}</span>}
          {contact.external_url && (
            <a
              href={contact.external_url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 hover:text-white/70"
            >
              Open in Google Contacts
              <ExternalLink className="size-3" />
            </a>
          )}
        </div>
      </footer>
    </div>
  );
}

export function ContactsPage() {
  const {
    contacts,
    isLoading,
    sources,
    syncNow,
    syncing,
    saving,
    updateContact,
    createContact,
    deleteContact,
    allowEditing,
    setTags,
    setPhoto,
    changingPhoto,
  } = useContacts();
  const { data: memory } = useQuery(listMemoryPeopleOptions({ client }));
  const rows = useMemo(
    () => peopleRows(contacts, memory?.people ?? []),
    [contacts, memory],
  );
  const today = useLocalDay();
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<Filter>({ kind: "all" });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [mode, setMode] = useState<"view" | "edit" | "new">("view");
  const [confirmDelete, setConfirmDelete] = useState(false);

  const knownTags = useMemo(
    () =>
      [...new Set(contacts.flatMap((c) => c.tags))].sort((a, b) =>
        a.localeCompare(b, "sv", { sensitivity: "base" }),
      ),
    [contacts],
  );
  // A filter whose tag is gone from everyone shows everyone.
  const active: Filter =
    filter.kind === "tag" && !knownTags.includes(filter.tag)
      ? { kind: "all" }
      : filter;
  const filtered = useMemo(
    () =>
      rows.filter(
        (row) =>
          matchesRow(row, search) &&
          (active.kind === "all" ||
            (active.kind === "life"
              ? row.person !== null
              : !!row.contact?.tags.includes(active.tag))),
      ),
    [rows, search, active],
  );
  const groups = useMemo(() => groupByLetter(filtered), [filtered]);
  const selectedRow = rows.find((row) => row.id === selectedId) ?? null;
  const selected = selectedRow?.contact ?? null;
  const sourceOf = (id: string) => sources.find((s) => s.id === id);
  const editable = sources.find((s) => s.can_edit);
  const open = (id: string | null) => {
    setSelectedId(id);
    setMode("view");
  };
  const unconnected = rows.length === 0 && sources.length === 0 && !isLoading;
  // Side by side when there's room; on a phone, one or the other.
  const showsDetail = mode !== "view" || selectedRow !== null || unconnected;
  const lastSynced = sources
    .map((s) => s.synced_at)
    .filter((d): d is Date => !!d)
    .sort((a, b) => b.getTime() - a.getTime())[0];
  const error = sources.find((s) => s.sync_error)?.sync_error;

  return (
    <div className="@container -m-4 flex min-h-0 flex-1">
      <aside
        className={cn(
          "flex w-60 shrink-0 flex-col border-r border-white/[0.06] bg-white/[0.015] @max-xl:w-full @max-xl:border-r-0 @2xl:w-72",
          showsDetail && "@max-xl:hidden",
        )}
      >
        <div className="flex shrink-0 items-center gap-1.5 p-2.5 pb-1.5">
          <SearchInput
            className="flex-1"
            placeholder="Search people…"
            aria-label="Search people"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <IconButton
            title={
              lastSynced
                ? `Sync now - last synced ${formatDistanceToNow(lastSynced, { addSuffix: true })}`
                : "Sync now"
            }
            aria-label="Sync now"
            onClick={syncNow}
            disabled={syncing}
          >
            <RefreshCw className={cn(syncing && "animate-spin")} />
          </IconButton>
          {editable && (
            <PrimaryButton
              square
              title="New contact"
              aria-label="New contact"
              onClick={() => {
                setSelectedId(null);
                setMode("new");
              }}
            >
              <Plus className="size-4" />
            </PrimaryButton>
          )}
        </div>
        {(error || (sources.length > 0 && !lastSynced)) && (
          <p className="shrink-0 px-3.5 pb-2 text-11 text-white/45">
            {error ?? "Fetching your contacts…"}
          </p>
        )}

        {(knownTags.length > 0 || rows.some((row) => row.person)) && (
          <fieldset
            aria-label="Filter people"
            className="flex shrink-0 flex-wrap gap-1 px-2.5 pb-2"
          >
            {[
              { filter: { kind: "all" } as Filter, label: "All" },
              ...(rows.some((row) => row.person)
                ? [
                    {
                      filter: { kind: "life" } as Filter,
                      label: "In your life",
                    },
                  ]
                : []),
              ...knownTags.map((tag) => ({
                filter: { kind: "tag", tag } as Filter,
                label: tag,
              })),
            ].map((chip) => {
              const pressed =
                chip.filter.kind === active.kind &&
                (chip.filter.kind !== "tag" ||
                  (active.kind === "tag" && chip.filter.tag === active.tag));
              return (
                <button
                  key={chip.label}
                  type="button"
                  aria-pressed={pressed}
                  onClick={() => setFilter(chip.filter)}
                  className={cn(
                    "h-6 max-w-full truncate rounded-full px-2.5 text-11 font-medium ring-1 transition-colors duration-150",
                    pressed
                      ? "bg-white/[0.1] text-white/90 ring-white/15"
                      : "text-white/50 ring-white/[0.06] hover:bg-white/[0.05] hover:text-white/80",
                  )}
                >
                  {chip.label}
                </button>
              );
            })}
          </fieldset>
        )}

        <div className="flex-1 overflow-y-auto px-1.5 pb-2">
          {groups.map(({ letter, contacts: people }) => (
            <div key={letter}>
              <h4 className="px-2.5 pt-2.5 pb-1 text-11 font-semibold text-white/35">
                {letter}
              </h4>
              {people.map((row) => (
                <button
                  key={row.id}
                  type="button"
                  onClick={() => open(row.id)}
                  className={cn(
                    "flex w-full min-w-0 items-center gap-2.5 rounded-xl px-2 py-1.5 text-left transition-colors duration-150",
                    row.id === selectedId
                      ? "bg-white/[0.08] text-white/90"
                      : "text-white/70 hover:bg-white/[0.05] hover:text-white/90",
                  )}
                >
                  <Avatar
                    contact={
                      row.contact ?? {
                        display_name: row.display_name,
                        photo_url: null,
                      }
                    }
                    size="sm"
                  />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-13">
                      {row.display_name || "No name"}
                    </span>
                    {subtitleOf(row) && (
                      <span className="truncate text-11 text-white/35">
                        {subtitleOf(row)}
                      </span>
                    )}
                  </span>
                  {row.contact && (
                    <ListAge birthday={row.contact.birthday} today={today} />
                  )}
                </button>
              ))}
            </div>
          ))}
          {!isLoading && filtered.length === 0 && (
            <p className="px-2 py-6 text-center text-12 text-white/40">
              {rows.length ? "No matches" : "Nobody here yet"}
            </p>
          )}
        </div>
      </aside>

      <section
        className={cn(
          "min-w-0 flex-1 overflow-y-auto",
          !showsDetail && "@max-xl:hidden",
        )}
      >
        {mode === "view" && selectedRow && (
          <QuietButton
            className="mt-3 ml-3 @xl:hidden"
            onClick={() => open(null)}
          >
            <ArrowLeft />
            All people
          </QuietButton>
        )}
        {mode === "new" && editable ? (
          <ContactEditor
            key="new"
            contact={null}
            saving={saving}
            onCancel={() => setMode("view")}
            onSave={(changes) =>
              void createContact(editable.id, changes).then(
                (created) => open(created.id),
                () => {},
              )
            }
          />
        ) : selected && mode === "edit" ? (
          <ContactEditor
            key={selected.id}
            contact={selected}
            saving={saving}
            onCancel={() => setMode("view")}
            onSave={(changes) =>
              void updateContact(selected.id, changes).then(
                () => setMode("view"),
                () => {},
              )
            }
            onDelete={() => setConfirmDelete(true)}
          />
        ) : selected ? (
          <ContactDetail
            contact={selected}
            source={sourceOf(selected.source_id)}
            onEdit={() => setMode("edit")}
            onAllowEditing={() => allowEditing(selected.source_id)}
            onPhoto={(file) =>
              void photoForUpload(file)
                .then((photo) => setPhoto(selected.id, photo))
                .catch(() => {})
            }
            changingPhoto={changingPhoto}
            story={
              selectedRow?.person && (
                <LifePerson
                  key={selectedRow.person.id}
                  id={selectedRow.person.id}
                  inContact
                  onRemoved={() => {}}
                />
              )
            }
            tags={
              <ContactTags
                key={selected.id}
                contact={selected}
                knownTags={knownTags}
                onTags={(tags) => setTags(selected.id, tags)}
              />
            }
          />
        ) : selectedRow?.person ? (
          <div className="mx-auto max-w-3xl px-6 py-8">
            <LifePerson
              key={selectedRow.person.id}
              id={selectedRow.person.id}
              onRemoved={() => open(null)}
            />
          </div>
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center">
            <Users className="size-8 text-white/25" />
            {unconnected ? (
              <>
                <p className="text-13 font-medium text-white/80">
                  No address book connected
                </p>
                <p className="max-w-xs text-12 text-white/45">
                  Connect a Google account and its contacts show up here, kept
                  in sync both ways.
                </p>
                <ConnectInSettings label="Connect Google" />
              </>
            ) : (
              <p className="text-12 text-white/45">
                Pick someone to see how to reach them and what you share.
              </p>
            )}
          </div>
        )}
      </section>

      <ConfirmDeleteDialog
        open={confirmDelete && !!selected}
        onOpenChange={setConfirmDelete}
        title="Delete this contact?"
        description={
          <>
            {selected?.display_name || "This contact"} is deleted from Google
            Contacts too, and so from your phone.
          </>
        }
        onConfirm={() => {
          if (!selected) return;
          void deleteContact(selected.id).then(
            () => {
              setConfirmDelete(false);
              open(null);
            },
            () => setConfirmDelete(false),
          );
        }}
      />
    </div>
  );
}
