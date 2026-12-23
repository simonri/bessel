import { useEffect } from "react";
import {
  groupOf,
  PAGE_REGISTRY,
  type PageKey,
  preloadPage,
} from "@/components/pages";
import { usePageVisibility } from "@/components/use-page-visibility";
import { userStorage } from "@/lib/user-storage";
import { cn } from "@/lib/utils";

/** The page last open in each group, so its sidebar row takes you back there. */
const LAST_IN_GROUP_KEY = "bessel:lastInGroup";

export function lastInGroup(): Record<string, string> {
  try {
    return JSON.parse(userStorage.getItem(LAST_IN_GROUP_KEY) ?? "{}");
  } catch {
    return {};
  }
}

/** The pages that belong with this one, a tab each; nothing for a page on its own. */
export function PageTabs({
  page,
  onSelectPage,
}: {
  page: PageKey;
  onSelectPage: (page: PageKey) => void;
}) {
  const { isVisible } = usePageVisibility();
  const group = groupOf(page);
  // One opened from search shows its tab too, though it's hidden otherwise.
  const pages = (group?.pages ?? []).filter((p) => p === page || isVisible(p));

  useEffect(() => {
    if (!group) return;
    userStorage.setItem(
      LAST_IN_GROUP_KEY,
      JSON.stringify({ ...lastInGroup(), [group.key]: page }),
    );
  }, [group, page]);

  if (!group || pages.length < 2) return null;
  return (
    <nav
      aria-label={group.title}
      className="flex shrink-0 gap-5 overflow-x-auto border-b border-white/[0.07] px-6 max-md:px-4"
    >
      {pages.map((p) => (
        <button
          key={p}
          type="button"
          aria-current={p === page ? "page" : undefined}
          onClick={() => onSelectPage(p)}
          onPointerEnter={() => preloadPage(p)}
          onFocus={() => preloadPage(p)}
          className={cn(
            "shrink-0 border-b py-2.5 text-13 font-medium outline-none transition-colors duration-150 focus-visible:text-strong",
            p === page
              ? "border-white/70 text-strong"
              : "border-transparent text-muted hover:text-normal",
          )}
        >
          {PAGE_REGISTRY[p].title}
        </button>
      ))}
    </nav>
  );
}
