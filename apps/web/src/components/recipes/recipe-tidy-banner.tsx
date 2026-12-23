import { Loader2, Sparkles } from "lucide-react";
import { Notice, PrimaryButton } from "@/components/ui-kit";
import { cn } from "@/lib/utils";
import { useWorkingPhrase } from "./recipe-import-dialog";

/** Offered on recipes still stored as plain text: one tap sorts them into the structured format. */
export function RecipeTidyBanner({
  pending,
  disabled,
  onTidy,
}: {
  pending: boolean;
  disabled: boolean;
  onTidy: () => void;
}) {
  const phrase = useWorkingPhrase(pending);
  return (
    <div className="mx-auto w-full max-w-2xl px-5 pt-4">
      <Notice
        tone="accent"
        icon={
          <Sparkles className={cn(pending && "motion-safe:animate-pulse")} />
        }
        actions={
          <PrimaryButton size="sm" onClick={onTidy} disabled={disabled}>
            {pending ? <Loader2 className="animate-spin" /> : <Sparkles />}
            {pending ? "Splitting…" : "Split into steps"}
          </PrimaryButton>
        }
      >
        <p role="status">
          {pending
            ? phrase
            : "Written as plain text. Sort it into ingredients, steps and timers?"}
        </p>
      </Notice>
    </div>
  );
}
