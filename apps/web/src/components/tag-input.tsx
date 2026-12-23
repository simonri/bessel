import { FIELD_STYLE, FLOATING_SURFACE } from "@bessel/ui/lib/control-style";
import { X } from "lucide-react";
import { useRef, useState } from "react";
import { cn } from "@/lib/utils";

const PRESET_TAGS = [
  "lunch",
  "dinner",
  "breakfast",
  "brunch",
  "coffee",
  "drinks",
  "dessert",
  "date night",
  "family",
  "business",
  "takeaway",
  "fine dining",
  "casual",
  "street food",
  "rooftop",
  "hidden gem",
  "must try",
  "local favorite",
];

const TAG_COLORS = [
  "bg-blue-500/10 text-blue-300 border-blue-400/20",
  "bg-purple-500/10 text-purple-300 border-purple-400/20",
  "bg-pink-500/10 text-pink-300 border-pink-400/20",
  "bg-orange-500/10 text-orange-300 border-orange-400/20",
  "bg-teal-500/10 text-teal-300 border-teal-400/20",
  "bg-indigo-500/10 text-indigo-300 border-indigo-400/20",
  "bg-rose-500/10 text-rose-300 border-rose-400/20",
  "bg-cyan-500/10 text-cyan-300 border-cyan-400/20",
];

function getTagColor(tag: string) {
  let hash = 0;
  for (let i = 0; i < tag.length; i++) {
    hash = tag.charCodeAt(i) + ((hash << 5) - hash);
  }
  return TAG_COLORS[Math.abs(hash) % TAG_COLORS.length];
}

export function Tag({ tag, onRemove }: { tag: string; onRemove?: () => void }) {
  return (
    <span
      className={`inline-flex max-w-full items-center gap-1 whitespace-nowrap rounded-md border px-1.5 py-0.5 text-12 font-medium ${getTagColor(tag)}`}
    >
      <span className="truncate">{tag}</span>
      {onRemove && (
        <button
          type="button"
          aria-label={`Remove ${tag}`}
          onClick={onRemove}
          className="shrink-0 hover:opacity-70 -mr-0.5"
        >
          <X className="size-3" />
        </button>
      )}
    </span>
  );
}

export function TagDisplay({ tags }: { tags: string[] }) {
  if (tags.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-1">
      {tags.map((tag) => (
        <Tag key={tag} tag={tag} />
      ))}
    </div>
  );
}

interface TagInputProps {
  tags: string[];
  onChange: (tags: string[]) => void;
  /** Offered as you type; place tags by default. */
  suggestions?: string[];
  /** How a typed tag is stored; lower case by default. */
  normalize?: (tag: string) => string;
  placeholder?: string;
}

const lowerCase = (tag: string) => tag.trim().toLowerCase();

export function TagInput({
  tags,
  onChange,
  suggestions = PRESET_TAGS,
  normalize = lowerCase,
  placeholder = "Add tags...",
}: TagInputProps) {
  const [input, setInput] = useState("");
  const [showSuggestions, setShowSuggestions] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const has = (tag: string) =>
    tags.some((t) => t.toLowerCase() === tag.toLowerCase());

  const addTag = (tag: string) => {
    const normalized = normalize(tag);
    if (normalized && !has(normalized)) {
      onChange([...tags, normalized]);
    }
    setInput("");
    setShowSuggestions(false);
    inputRef.current?.focus();
  };

  const removeTag = (tag: string) => {
    onChange(tags.filter((t) => t !== tag));
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if ((e.key === "Enter" || e.key === ",") && input.trim()) {
      e.preventDefault();
      addTag(input);
    } else if (e.key === "Backspace" && !input && tags.length > 0) {
      onChange(tags.slice(0, -1));
    } else if (e.key === "Escape") {
      setShowSuggestions(false);
    }
  };

  const filteredSuggestions = suggestions.filter(
    (s) =>
      !has(s) &&
      (input ? s.toLowerCase().includes(input.trim().toLowerCase()) : true),
  );

  return (
    <div className="space-y-2">
      <div className="relative">
        <div
          className={cn(
            FIELD_STYLE,
            "flex min-h-8 cursor-text flex-wrap items-center gap-1.5 rounded-lg px-2.5 py-1 focus-within:border-primary-500/50 focus-within:bg-white/[0.06]",
          )}
          onClick={() => inputRef.current?.focus()}
        >
          {tags.map((tag) => (
            <Tag key={tag} tag={tag} onRemove={() => removeTag(tag)} />
          ))}
          <input
            ref={inputRef}
            aria-label="Add a tag"
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            onFocus={() => setShowSuggestions(true)}
            onBlur={() => {
              // Delay to allow click on suggestion
              setTimeout(() => setShowSuggestions(false), 150);
            }}
            placeholder={tags.length === 0 ? placeholder : ""}
            className="bg-transparent text-13 outline-none flex-1 min-w-[80px] placeholder:text-white/25"
          />
        </div>

        {/* Suggestions dropdown */}
        {showSuggestions && filteredSuggestions.length > 0 && (
          <div
            className={cn(
              FLOATING_SURFACE,
              "absolute z-10 mt-1 max-h-40 w-full overflow-y-auto p-1.5",
            )}
          >
            {filteredSuggestions.slice(0, 8).map((suggestion) => (
              <button
                key={suggestion}
                type="button"
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-13 text-white/75 transition-colors duration-150 hover:bg-white/[0.06] hover:text-white/95"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => addTag(suggestion)}
              >
                <span
                  className={`size-2 rounded-full ${getTagColor(suggestion).split(" ")[0]}`}
                />
                {suggestion}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
