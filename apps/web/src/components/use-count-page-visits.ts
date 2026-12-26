import { countPageVisit } from "@bessel/client";
import { useEffect } from "react";
import type { PageKey } from "@/components/pages";
import { client } from "@/lib/client";
import { useLocalDay } from "@/lib/local-day";

/** Shorter than this is passing by, not using it. */
const STAYS_MS = 5_000;

/**
 * Counts that a page was opened, once per stay and day, so what nobody uses can
 * go. Shown under Settings > Pages.
 */
export function useCountPageVisits(page: PageKey) {
  const day = useLocalDay();
  // A new day counts the open page again.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stop = () => {
      window.removeEventListener("focus", start);
      window.removeEventListener("blur", pause);
      clearTimeout(timer);
    };
    const count = () => {
      stop();
      // Not worth bothering anyone with when it fails.
      countPageVisit({ client, body: { page } }).catch(() => {});
    };
    function pause() {
      clearTimeout(timer);
    }
    function start() {
      clearTimeout(timer);
      timer = setTimeout(count, STAYS_MS);
    }
    window.addEventListener("focus", start);
    window.addEventListener("blur", pause);
    if (document.hasFocus()) start();
    return stop;
  }, [page, day]);
}
