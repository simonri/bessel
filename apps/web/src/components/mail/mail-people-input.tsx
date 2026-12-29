import {
  findMailRecipientsOptions,
  type MailPersonSchema,
} from "@bessel/client";
import { FIELD_STYLE } from "@bessel/ui/lib/control-style";
import { useQuery } from "@tanstack/react-query";
import {
  type ClipboardEvent,
  type KeyboardEvent,
  useId,
  useState,
} from "react";
import { RemovableChip } from "@/components/ui-kit";
import { useDebounced } from "@/hooks/use-debounced";
import { client } from "@/lib/client";
import { cn } from "@/lib/utils";
import { parsePerson, personName, splitPeople } from "./mail-text";

const SUGGESTION_DELAY_MS = 150;

/** Who a mail goes to: typed, pasted or picked among those the user has written with. */
export function MailPeopleInput({
  label,
  people,
  typed,
  onPeople,
  onTyped,
  autoFocus,
}: {
  label: string;
  people: MailPersonSchema[];
  /** What is written but not yet an address, kept outside so that sending can see it. */
  typed: string;
  onPeople: (people: MailPersonSchema[]) => void;
  onTyped: (typed: string) => void;
  autoFocus?: boolean;
}) {
  const id = useId();
  const [active, setActive] = useState(0);
  const [open, setOpen] = useState(false);
  const search = useDebounced(typed.trim(), SUGGESTION_DELAY_MS);
  const { data } = useQuery({
    ...findMailRecipientsOptions({ client, query: { search: search || "-" } }),
    enabled: open && search !== "",
    placeholderData: (previous) => previous,
  });
  const chosen = new Set(people.map((p) => p.address?.toLowerCase()));
  const suggestions =
    open && typed.trim() && search
      ? (data?.people ?? []).filter(
          (p) => !chosen.has(p.address?.toLowerCase()),
        )
      : [];
  const picked = suggestions[Math.min(active, suggestions.length - 1)];

  const add = (added: MailPersonSchema[], rest = "") => {
    onPeople([
      ...people,
      ...added.filter((p) => !chosen.has(p.address?.toLowerCase())),
    ]);
    onTyped(rest);
    setActive(0);
  };
  const take = (words: string) => {
    const { people: found, rest } = splitPeople(words);
    if (found.length > 0) add(found, rest);
    return found.length > 0;
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    const { key } = event;
    if ((key === "ArrowDown" || key === "ArrowUp") && suggestions.length > 0) {
      event.preventDefault();
      const step = key === "ArrowDown" ? 1 : -1;
      setActive((active + step + suggestions.length) % suggestions.length);
    } else if (key === "Escape" && suggestions.length > 0) {
      event.stopPropagation();
      setOpen(false);
    } else if (key === "Backspace" && typed === "" && people.length > 0) {
      onPeople(people.slice(0, -1));
    } else if (
      (key === "Enter" && !event.ctrlKey && !event.metaKey) ||
      key === "," ||
      key === ";" ||
      key === "Tab"
    ) {
      if (typed.trim() === "") {
        if (key !== "Tab") event.preventDefault();
        return;
      }
      // A whole address is what was meant, whoever else it looks like.
      if (parsePerson(typed)) take(typed);
      else if (picked && key !== "," && key !== ";") add([picked]);
      else if (key === "Tab") return;
      event.preventDefault();
    }
  };
  const onPaste = (event: ClipboardEvent) => {
    if (take(typed + event.clipboardData.getData("text")))
      event.preventDefault();
  };

  return (
    <div className="relative min-w-0 flex-1">
      <div
        className={cn(
          FIELD_STYLE,
          "flex min-h-8 w-full flex-wrap items-center gap-1 rounded-lg px-2 py-1",
        )}
      >
        {people.map((person) => (
          <RemovableChip
            key={person.address}
            removeLabel={`Remove ${personName(person)}`}
            onRemove={() => onPeople(people.filter((p) => p !== person))}
          >
            <span title={person.address ?? undefined}>
              {personName(person)}
            </span>
          </RemovableChip>
        ))}
        <input
          // biome-ignore lint/a11y/noAutofocus: a new mail starts with who it is for
          autoFocus={autoFocus}
          type="text"
          inputMode="email"
          autoCapitalize="none"
          autoComplete="off"
          spellCheck={false}
          role="combobox"
          aria-label={label}
          aria-autocomplete="list"
          aria-expanded={suggestions.length > 0}
          aria-controls={`${id}-list`}
          aria-activedescendant={
            picked ? `${id}-${suggestions.indexOf(picked)}` : undefined
          }
          className="h-6 min-w-24 flex-1 bg-transparent px-1 text-13 outline-none"
          value={typed}
          onChange={(event) => {
            onTyped(event.target.value);
            setActive(0);
            setOpen(true);
          }}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          onBlur={() => {
            setOpen(false);
            take(typed);
          }}
        />
      </div>
      <div
        id={`${id}-list`}
        role="listbox"
        aria-label={`Suggestions for ${label.toLowerCase()}`}
        hidden={suggestions.length === 0}
        className="absolute inset-x-0 top-full z-20 mt-1 overflow-hidden rounded-lg border border-white/10 bg-popover p-1 shadow-lg"
      >
        {suggestions.map((person, i) => (
          <div
            key={person.address}
            id={`${id}-${i}`}
            role="option"
            tabIndex={-1}
            aria-selected={person === picked}
            className={cn(
              "flex cursor-pointer flex-col rounded-md px-2 py-1.5 text-13",
              person === picked && "bg-white/10",
            )}
            onMouseEnter={() => setActive(i)}
            // Before the field loses focus and what is typed with it.
            onMouseDown={(event) => {
              event.preventDefault();
              add([person]);
            }}
          >
            <span className="truncate">{personName(person)}</span>
            {person.name && (
              <span className="truncate text-12 text-muted">
                {person.address}
              </span>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
