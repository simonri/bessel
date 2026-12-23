import { ROW_STYLE } from "@bessel/ui/lib/control-style";
import { format } from "date-fns";
import { Dumbbell, LogIn, MapPin, Monitor, Moon, Sun } from "lucide-react";
import { Disc } from "@/components/ui-kit";
import { cn } from "@/lib/utils";
import { LANE_META, type Moment } from "./day-summary";

const KIND: Record<Moment["kind"], { icon: typeof Moon; hue: number }> = {
  sleep: { icon: Moon, hue: LANE_META.sleep.hue },
  wake: { icon: Sun, hue: 75 },
  workout: { icon: Dumbbell, hue: LANE_META.workouts.hue },
  screen: { icon: Monitor, hue: LANE_META.pc.hue },
  place: { icon: MapPin, hue: LANE_META.places.hue },
};

const RAIL = "absolute left-1/2 w-px -translate-x-1/2 bg-white/[0.08]";

/** The day as a short, readable story. */
export function MomentsList({ moments }: { moments: Moment[] }) {
  if (moments.length === 0) return null;
  return (
    <ol className="-m-2 flex flex-col">
      {moments.map((m, i) => {
        const { icon: Icon, hue } = KIND[m.kind] ?? { icon: LogIn, hue: 0 };
        return (
          <li
            key={`${m.ts}-${m.kind}-${m.text}`}
            className={cn(ROW_STYLE, "relative")}
          >
            <span className="w-10 shrink-0 text-11 tabular-nums text-white/40">
              {format(new Date(m.ts * 1000), "HH:mm")}
            </span>
            {/* The rail is drawn per row, above and below each icon, so it
                always runs through the icons' centres and stops at the ends. */}
            <span className="relative flex shrink-0 items-center self-stretch">
              {i > 0 && (
                <span
                  aria-hidden
                  className={`${RAIL} -top-1.5 bottom-[calc(50%+0.875rem)]`}
                />
              )}
              {i < moments.length - 1 && (
                <span
                  aria-hidden
                  className={`${RAIL} top-[calc(50%+0.875rem)] -bottom-1.5`}
                />
              )}
              <Disc small hue={hue} className="[&_svg]:size-3">
                <Icon />
              </Disc>
            </span>
            <span className="min-w-0 flex-1 truncate text-13 text-white/80">
              {m.text}
            </span>
            {m.detail && (
              <span className="shrink-0 pr-1 text-11 tabular-nums text-white/35">
                {m.detail}
              </span>
            )}
          </li>
        );
      })}
    </ol>
  );
}
