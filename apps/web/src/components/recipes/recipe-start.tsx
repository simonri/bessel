import type { RecipeSchema } from "@bessel/client";
import { ChefHat, Plus, Shuffle, Sparkles } from "lucide-react";
import { EmptyState, PrimaryButton, SoftButton } from "@/components/ui-kit";

/** Beside the list while no recipe is open: get going, or let chance decide. */
export function RecipeStart({
  recipes,
  totalCount,
  onOpen,
  onCreate,
  onImport,
}: {
  /** What the list shows, so chance keeps to the search and filter. */
  recipes: RecipeSchema[];
  totalCount: number;
  onOpen: (recipe: RecipeSchema) => void;
  onCreate: () => void;
  onImport: () => void;
}) {
  if (totalCount === 0) {
    return (
      <div className="flex h-full items-center justify-center p-6">
        <EmptyState icon={<ChefHat />} title="No recipes yet">
          Paste one from anywhere and it gets sorted into ingredients and steps.
          <span className="mt-3 flex flex-wrap justify-center gap-2">
            <PrimaryButton onClick={onImport}>
              <Sparkles className="size-3.5" />
              Paste a recipe
            </PrimaryButton>
            <SoftButton size="default" onClick={onCreate}>
              <Plus className="size-3.5" />
              Write one
            </SoftButton>
          </span>
        </EmptyState>
      </div>
    );
  }
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
      <p className="text-13 text-white/45">Pick a recipe, or</p>
      <SoftButton
        size="default"
        disabled={recipes.length === 0}
        onClick={() =>
          onOpen(recipes[Math.floor(Math.random() * recipes.length)])
        }
      >
        <Shuffle className="size-3.5" />
        Surprise me
      </SoftButton>
    </div>
  );
}
