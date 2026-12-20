import {
  type RecipeImportResult,
  structureRecipeTextMutation,
} from "@bessel/client";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@bessel/ui/components/dialog";
import { Textarea } from "@bessel/ui/components/textarea";
import { useMutation } from "@tanstack/react-query";
import { CircleAlert, Loader2, Sparkles } from "lucide-react";
import { useEffect, useState } from "react";
import { Notice, PrimaryButton, QuietButton } from "@/components/ui-kit";
import { errorDetail } from "@/lib/api-error";
import { client } from "@/lib/client";
import { cn } from "@/lib/utils";

export const RECIPE_IMPORT_MAX_CHARS = 20_000;

const WORKING_PHRASES = [
  "Reading your recipe…",
  "Finding the ingredients…",
  "Lining up the steps…",
  "Setting the timers…",
];

export const IMPORT_FALLBACK_ERROR =
  "Couldn't reach the recipe helper. Try again in a moment.";

/** Cycles through what the helper is "doing" so a few seconds of waiting feel alive. */
export function useWorkingPhrase(active: boolean): string {
  const [index, setIndex] = useState(0);
  useEffect(() => {
    if (!active) {
      setIndex(0);
      return;
    }
    const id = setInterval(
      () => setIndex((i) => (i + 1) % WORKING_PHRASES.length),
      1800,
    );
    return () => clearInterval(id);
  }, [active]);
  return WORKING_PHRASES[index];
}

/**
 * Paste a recipe from anywhere — a website, notes, a message — and get it back
 * sorted into ingredients and steps. The text survives closing the dialog and
 * failed attempts, so nothing pasted is ever lost.
 */
export function RecipeImportDialog({
  open,
  onOpenChange,
  onImported,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onImported: (result: RecipeImportResult) => void;
}) {
  const [text, setText] = useState("");
  const structure = useMutation({
    ...structureRecipeTextMutation({ client }),
    // Shown inline below the text instead.
    meta: { errorToast: false },
    onSuccess: (result) => {
      setText("");
      onImported(result);
      onOpenChange(false);
    },
  });
  const phrase = useWorkingPhrase(structure.isPending);

  const trimmed = text.trim();
  const tooLong = trimmed.length > RECIPE_IMPORT_MAX_CHARS;
  const canSubmit = trimmed.length > 0 && !tooLong && !structure.isPending;

  const submit = () => {
    if (canSubmit) structure.mutate({ client, body: { text: trimmed } });
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!structure.isPending) onOpenChange(next);
      }}
    >
      <DialogContent
        className="w-[calc(100vw-2rem)] max-w-lg gap-4 p-5"
        showCloseButton={!structure.isPending}
      >
        <div className="flex items-start gap-3 pr-8">
          <span
            aria-hidden
            className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-primary-500/15 text-primary-300 ring-1 ring-primary-400/20"
          >
            <Sparkles className="size-4" />
          </span>
          <div className="flex flex-col gap-0.5">
            <DialogTitle>Paste a recipe</DialogTitle>
            <DialogDescription>
              From a website, your notes or a message - it gets sorted into
              ingredients, steps and timers for you.
            </DialogDescription>
          </div>
        </div>

        <div className="relative">
          <Textarea
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              if (structure.isError) structure.reset();
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                submit();
              }
            }}
            readOnly={structure.isPending}
            aria-label="Recipe text"
            placeholder={
              "Pancakes\n\n2½ dl flour\n5 dl milk\n3 eggs\n\nWhisk everything together and let it rest for 10 minutes…"
            }
            // The dialog exists to receive a paste.
            autoFocus
            className={cn(
              "h-64 resize-none leading-relaxed",
              structure.isPending && "opacity-40",
            )}
          />
          {structure.isPending && (
            <div
              role="status"
              className="pointer-events-none absolute inset-0 flex items-center justify-center"
            >
              <span className="flex items-center gap-2 rounded-full bg-panel/90 px-3.5 py-1.5 text-12 font-medium text-white/80 ring-1 ring-white/10 shadow-lg">
                <Sparkles className="size-3.5 text-primary-300 motion-safe:animate-pulse" />
                {phrase}
              </span>
            </div>
          )}
        </div>

        {structure.isError && (
          <Notice
            role="alert"
            tone="danger"
            icon={<CircleAlert />}
            title={errorDetail(structure.error, IMPORT_FALLBACK_ERROR)}
          >
            Your text is still here - tweak it and try again.
          </Notice>
        )}

        <div className="flex items-center justify-between gap-3">
          <span
            className={cn("text-11", tooLong ? "text-danger" : "text-white/30")}
          >
            {tooLong
              ? "That's a lot - paste just the recipe part"
              : "Ctrl/⌘ + Enter to sort it"}
          </span>
          <div className="flex items-center gap-1.5">
            <QuietButton
              size="default"
              onClick={() => onOpenChange(false)}
              disabled={structure.isPending}
            >
              Cancel
            </QuietButton>
            <PrimaryButton onClick={submit} disabled={!canSubmit}>
              {structure.isPending ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <Sparkles className="size-3.5" />
              )}
              {structure.isPending ? "Sorting…" : "Sort it out"}
            </PrimaryButton>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
