import { addDays, format, setHours, startOfDay } from "date-fns";
import { useEffect, useMemo, useState } from "react";

/** A day lasts until you sleep: at two in the morning it's still yesterday. The
 *  iPhone app (Clock.swift) and the API (mcp/dates.py) turn over at the same hour. */
const DAY_STARTS_HOUR = 5;

/** Noon of the day one is still in at `now`. */
export function wakingDay(now: Date, startsAt = DAY_STARTS_HOUR): Date {
  const midnight = startOfDay(now);
  return setHours(
    now.getHours() < startsAt ? addDays(midnight, -1) : midnight,
    12,
  );
}

/** The local calendar day of `date` as "yyyy-mm-dd". */
export function localIsoDay(date: Date): string {
  return format(date, "yyyy-MM-dd");
}

/** A "yyyy-mm-dd" day as the API's `date` query params take it: a Date at
 *  UTC midnight, which the client serializes to exactly that day. */
export function apiDate(day: string): Date {
  return new Date(`${day}T00:00:00Z`);
}

/** A date-only API field, which arrives as a Date at UTC midnight, as local
 *  midnight of that same calendar day. */
export function fromApiDate(day: Date): Date {
  return new Date(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate());
}

/** Milliseconds until the day turns over after `now`. */
export function msUntilNextLocalDay(
  now: Date,
  startsAt = DAY_STARTS_HOUR,
): number {
  const next = setHours(
    startOfDay(addDays(wakingDay(now, startsAt), 1)),
    startsAt,
  );
  return next.getTime() - now.getTime();
}

/** The day one is in as "yyyy-mm-dd", updated when it rolls over while the app
 *  stays open. `startsAt` 0 goes by the calendar, for what is counted per date. */
export function useLocalDay(startsAt = DAY_STARTS_HOUR): string {
  const [day, setDay] = useState(() =>
    localIsoDay(wakingDay(new Date(), startsAt)),
  );

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const sync = () => {
      clearTimeout(timer);
      const now = new Date();
      setDay(localIsoDay(wakingDay(now, startsAt)));
      // Timers drift or stall across sleep, so the visibility check below
      // catches a rollover this one missed.
      timer = setTimeout(sync, msUntilNextLocalDay(now, startsAt) + 1_000);
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") sync();
    };
    sync();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [startsAt]);

  return day;
}

/** Today as an API `date` param, stable until the local day changes. */
export function useApiToday(): Date {
  const day = useLocalDay();
  return useMemo(() => apiDate(day), [day]);
}
