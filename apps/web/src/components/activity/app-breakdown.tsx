import type { ActivityAppSummary } from "@bessel/client";
import { ROW_STYLE } from "@bessel/ui/lib/control-style";
import { cn } from "@bessel/ui/lib/utils";
import { useState } from "react";
import { Card, CardList, Disc, Meter } from "@/components/ui-kit";
import { pastel } from "@/lib/pastel";
import { fmtDur } from "@/routes/_app/-activity-utils";
import { appHue } from "./activity-insights";

const VISIBLE_APPS = 6;

/** Where the time went: one soft pastel bar per app, each app its own colour. */
export function AppBreakdown({
  apps,
  displayName,
}: {
  apps: readonly ActivityAppSummary[];
  displayName: (appClass: string) => string;
}) {
  const [showAll, setShowAll] = useState(false);
  const max = Math.max(...apps.map((a) => a.active_secs), 1);
  const visible = showAll ? apps : apps.slice(0, VISIBLE_APPS);

  return (
    <Card>
      <CardList as="div">
        {visible.map((app) => {
          const name = displayName(app.app_class);
          const hue = appHue(app.app_class);
          return (
            <div key={app.app_class} className={ROW_STYLE}>
              <Disc aria-hidden hue={hue}>
                {name.slice(0, 1)}
              </Disc>
              <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                <div className="flex items-baseline justify-between gap-3">
                  <span className="truncate text-13 text-strong">{name}</span>
                  <span className="shrink-0 text-12 tabular-nums text-normal">
                    {fmtDur(app.active_secs)}
                    <span className="ml-2 text-11 text-muted">
                      {Math.round(app.percentage)}%
                    </span>
                  </span>
                </div>
                <Meter
                  fraction={app.active_secs / max}
                  color={pastel(hue, 0.85)}
                />
              </div>
            </div>
          );
        })}
        {apps.length > VISIBLE_APPS && (
          <button
            type="button"
            onClick={() => setShowAll((v) => !v)}
            className={cn(ROW_STYLE, "text-soft")}
          >
            {showAll ? "Show fewer" : `Show all ${apps.length} apps`}
          </button>
        )}
      </CardList>
    </Card>
  );
}
