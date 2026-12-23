import {
  getMemoryPersonQueryKey,
  listMemoryPeopleQueryKey,
  type PersonDetail,
  updateMemoryPersonMutation,
} from "@bessel/client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Plus, X } from "lucide-react";
import { type FormEvent, useState } from "react";
import {
  Field,
  IconButton,
  Notice,
  PrimaryButton,
  QuietButton,
  SoftButton,
  TextInput,
} from "@/components/ui-kit";
import { errorDetail } from "@/lib/api-error";
import { client } from "@/lib/client";

interface SocialDraft {
  key: number;
  platform: string;
  handle: string;
  url: string | null;
  note: string;
}

/** A pasted address is kept as the address; anything else is a user name. */
export function readAccount(text: string): {
  handle: string | null;
  url: string | null;
} {
  const value = text.trim();
  if (/^https?:\/\//i.test(value)) return { handle: null, url: value };
  return { handle: value.replace(/^@/, "") || null, url: null };
}

/** "1992-05-03", or "05-03" without the year; null when it's neither. */
export function readBirthday(text: string): string | null {
  const value = text.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  if (/^(--)?\d{2}-\d{2}$/.test(value)) return `--${value.replace("--", "")}`;
  return null;
}

export function PersonForm({
  person,
  onDone,
}: {
  person: PersonDetail;
  onDone: () => void;
}) {
  const queryClient = useQueryClient();
  const [name, setName] = useState(person.name);
  const [aliases, setAliases] = useState(person.aliases.join(", "));
  const [relation, setRelation] = useState(person.relation ?? "");
  const [birthday, setBirthday] = useState(
    person.birthday?.replace(/^--/, "") ?? "",
  );
  const [livesIn, setLivesIn] = useState(person.lives_in ?? "");
  const [nextKey, setNextKey] = useState(person.socials.length);
  const [socials, setSocials] = useState<SocialDraft[]>(
    person.socials.map((social, key) => ({
      key,
      platform: social.platform,
      handle: social.handle ?? social.url ?? "",
      url: social.url ?? null,
      note: social.note ?? "",
    })),
  );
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
  const badBirthday = birthday.trim() !== "" && !readBirthday(birthday);
  const edit = (key: number, patch: Partial<SocialDraft>) =>
    setSocials((all) =>
      all.map((social) =>
        social.key === key ? { ...social, ...patch } : social,
      ),
    );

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
        birthday: readBirthday(birthday),
        lives_in: livesIn.trim() || null,
        socials: socials
          .filter(({ platform }) => platform.trim())
          .map(({ platform, handle, url, note }) => {
            const account = readAccount(handle);
            return {
              platform: platform.trim(),
              handle: account.handle,
              // An account can have both; the address only shows without a name.
              url: account.url ?? (account.handle ? url : null),
              note: note.trim() || null,
            };
          }),
      },
    });
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <div className="grid gap-3 @lg:grid-cols-2">
        <Field label="Name">
          {(id) => (
            <TextInput
              id={id}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          )}
        </Field>
        <Field label="Also called, separated by commas">
          {(id) => (
            <TextInput
              id={id}
              value={aliases}
              onChange={(e) => setAliases(e.target.value)}
            />
          )}
        </Field>
        <Field label="Who they are to you">
          {(id) => (
            <TextInput
              id={id}
              value={relation}
              maxLength={300}
              onChange={(e) => setRelation(e.target.value)}
            />
          )}
        </Field>
        <Field label="Lives in">
          {(id) => (
            <TextInput
              id={id}
              value={livesIn}
              maxLength={200}
              onChange={(e) => setLivesIn(e.target.value)}
            />
          )}
        </Field>
        <Field label="Birthday, with or without the year">
          {(id) => (
            <TextInput
              id={id}
              value={birthday}
              placeholder="1992-05-03 or 05-03"
              aria-invalid={badBirthday}
              onChange={(e) => setBirthday(e.target.value)}
            />
          )}
        </Field>
      </div>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-12 text-white/50">Social media</legend>
        {socials.map((social) => (
          <div key={social.key} className="flex items-center gap-2">
            <TextInput
              aria-label="Site"
              placeholder="Instagram"
              value={social.platform}
              maxLength={50}
              onChange={(e) => edit(social.key, { platform: e.target.value })}
              className="w-32 shrink-0"
            />
            <TextInput
              aria-label="User name or address"
              placeholder="User name or address"
              value={social.handle}
              onChange={(e) => edit(social.key, { handle: e.target.value })}
            />
            <TextInput
              aria-label="Note"
              placeholder="Note"
              value={social.note}
              maxLength={300}
              onChange={(e) => edit(social.key, { note: e.target.value })}
            />
            <IconButton
              title="Remove"
              aria-label={`Remove ${social.platform || "account"}`}
              onClick={() =>
                setSocials((all) => all.filter(({ key }) => key !== social.key))
              }
            >
              <X />
            </IconButton>
          </div>
        ))}
        <SoftButton
          className="self-start"
          onClick={() => {
            setSocials((all) => [
              ...all,
              { key: nextKey, platform: "", handle: "", url: null, note: "" },
            ]);
            setNextKey(nextKey + 1);
          }}
        >
          <Plus />
          Add account
        </SoftButton>
      </fieldset>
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
          disabled={!name.trim() || badBirthday || save.isPending}
        >
          Save
        </PrimaryButton>
      </div>
    </form>
  );
}
