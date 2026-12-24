import { useRouter, useRouterState } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import { isPageKey, type PageKey } from "@/components/pages";
import { userStorage } from "@/lib/user-storage";

const ACTIVE_PAGE_KEY = "bessel:activePage";

/** The page a link points at: `/accounts` or `/transactions?…`. */
function linkedPage(pathname: string): PageKey | null {
  const page = pathname.slice(1);
  return isPageKey(page) ? page : null;
}

function lastPage(): PageKey {
  const stored = userStorage.getItem(ACTIVE_PAGE_KEY);
  return isPageKey(stored) ? stored : "today";
}

/**
 * The page the shell shows: the last one opened, until a link goes to another.
 * Going somewhere else takes the link's address away again, so its filters
 * aren't there the next time that page opens. `onLink` hears of every link.
 */
export function useActivePage(
  onLink: () => void,
): [PageKey, (page: PageKey) => void] {
  const router = useRouter();
  // A new object for every navigation, also one to the address already shown.
  const location = useRouterState({ select: (state) => state.location });
  const [page, setPage] = useState<PageKey>(
    () => linkedPage(location.pathname) ?? lastPage(),
  );

  useEffect(() => {
    const linked = linkedPage(location.pathname);
    if (!linked) return;
    setPage(linked);
    onLink();
  }, [location, onLink]);

  useEffect(() => {
    userStorage.setItem(ACTIVE_PAGE_KEY, page);
  }, [page]);

  const openPage = useCallback(
    (next: PageKey) => {
      setPage(next);
      const linked = linkedPage(router.state.location.pathname);
      if (linked && linked !== next)
        void router.navigate({ to: "/", replace: true });
    },
    [router],
  );
  return [page, openPage];
}
