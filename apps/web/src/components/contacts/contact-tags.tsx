import type { ContactSchema } from "@bessel/client";
import { INLINE_FIELD_STYLE } from "@bessel/ui/lib/control-style";
import { cn } from "@bessel/ui/lib/utils";
import { Tag } from "lucide-react";
import { useId, useState } from "react";
import { Card, RemovableChip } from "@/components/ui-kit";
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
    <Card>
      <Section icon={Tag} title="Tags">
        <div className="flex flex-wrap items-center gap-1.5">
          {contact.tags.map((tag) => (
            <RemovableChip
              key={tag}
              removeLabel={`Remove ${tag}`}
              onRemove={() => onTags(contact.tags.filter((t) => t !== tag))}
            >
              {tag}
            </RemovableChip>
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
            className={cn(
              INLINE_FIELD_STYLE,
              "h-6 w-24 rounded-full px-2 text-12",
            )}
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
    </Card>
  );
}
