import type { ContactSchema } from "@bessel/client";
import { Tag, X } from "lucide-react";
import { useId, useState } from "react";
import { Section } from "./contact-section";

/** The user's own labels on a contact, kept in Bessel only. */
export function ContactTags({
  contact,
  knownTags,
  onTags,
}: {
  contact: ContactSchema;
  knownTags: string[];
  onTags: (tags: string[]) => void;
}) {
  const [draftTag, setDraftTag] = useState("");
  const listId = useId();
  const addTag = () => {
    const tag = draftTag.trim();
    setDraftTag("");
    if (!tag || contact.tags.some((t) => t.toLowerCase() === tag.toLowerCase()))
      return;
    onTags([...contact.tags, tag]);
  };
  return (
    <div className="rounded-2xl bg-white/[0.03] px-5 py-5 ring-1 ring-white/[0.06]">
      <Section icon={Tag} title="Tags">
        <div className="flex flex-wrap items-center gap-1.5">
          {contact.tags.map((tag) => (
            <span
              key={tag}
              className="flex h-6 max-w-full items-center gap-1 rounded-full bg-white/[0.06] pr-1 pl-2.5 text-12 text-white/80 ring-1 ring-white/[0.08]"
            >
              <span className="truncate">{tag}</span>
              <button
                type="button"
                aria-label={`Remove ${tag}`}
                onClick={() => onTags(contact.tags.filter((t) => t !== tag))}
                className="flex size-4 shrink-0 items-center justify-center rounded-full text-white/40 hover:bg-white/10 hover:text-white/80"
              >
                <X className="size-3" />
              </button>
            </span>
          ))}
          <input
            aria-label="Add tag"
            placeholder="Add tag"
            list={listId}
            value={draftTag}
            maxLength={50}
            onChange={(e) => setDraftTag(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                addTag();
              }
            }}
            onBlur={addTag}
            className="h-6 w-24 rounded-full bg-transparent px-2 text-12 text-white/80 outline-none placeholder:text-white/30 focus:bg-white/[0.05]"
          />
          <datalist id={listId}>
            {knownTags
              .filter((t) => !contact.tags.includes(t))
              .map((t) => (
                <option key={t} value={t} />
              ))}
          </datalist>
        </div>
      </Section>
    </div>
  );
}
