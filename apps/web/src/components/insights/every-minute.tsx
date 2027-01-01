import { getDayPeriodsOptions } from "@bessel/client";
import { Skeleton } from "@bessel/ui/components/skeleton";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { format, startOfDay, subDays } from "date-fns";
import { type MouseEvent, useEffect, useMemo, useRef, useState } from "react";
import { useOpenPage } from "@/components/open-page-context";
import {
  Card,
  ChartTooltip,
  EmptyState,
  LinkButton,
  Notice,
  Segmented,
  SoftButton,
} from "@/components/ui-kit";
import { client } from "@/lib/client";
import { pastel } from "@/lib/pastel";
import { setSelectedDay } from "@/lib/selected-day";
import { cn } from "@/lib/utils";
import {
  dayStartingAt,
  fmtDur,
  localDayBounds,
} from "@/routes/_app/-activity-utils";
import {
  blockAt,
  type DayRow,
  dayRows,
  KIND_META,
  KINDS,
  type KindSummary,
  kindPath,
  MINUTES_IN_DAY,
  rowLabels,
  summarizeKinds,
} from "./day-rows";

type Range = "month" | "season" | "year";

const RANGES: Record<
  Range,
  {
    label: string;
    days: number;
    rowHeight: number;
    gap: number;
    labels: "week" | "month";
  }
> = {
  month: {
    label: "4 weeks",
    days: 28,
    rowHeight: 14,
    gap: 2,
    labels: "week",
  },
  season: {
    label: "10 weeks",
    days: 70,
    rowHeight: 7,
    gap: 1,
    labels: "week",
  },
  year: { label: "1 year", days: 365, rowHeight: 2, gap: 0, labels: "month" },
};
const RANGE_OPTIONS = (["month", "season", "year"] as const).map((value) => ({
  value,
  label: RANGES[value].label,
}));

const HOURS = [0, 3, 6, 9, 12, 15, 18, 21, 24];
// The Overview's days turn over at six, so a night belongs to the evening before it.
const OVERVIEW_DAY_START = 6;

interface Spot {
  row: number;
  minute: number;
}

function clock(minute: number): string {
  const whole = Math.floor(minute);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(Math.floor(whole / 60))}:${pad(whole % 60)}`;
}

/** Each day as a row from midnight to midnight, coloured by what was going on. */
export function EveryMinute() {
  const [range, setRange] = useState<Range>("season");
  const { days } = RANGES[range];
  const todayKey = startOfDay(new Date()).getTime();
  const today = useMemo(() => new Date(todayKey), [todayKey]);
  const [startTs] = localDayBounds(subDays(today, days - 1));
  const [, endTs] = localDayBounds(today);

  const { data, isError, isPlaceholderData, refetch } = useQuery({
    ...getDayPeriodsOptions({
      client,
      query: { start_ts: startTs, end_ts: endTs },
    }),
    placeholderData: keepPreviousData,
  });
  const rows = useMemo(
    () => dayRows(data?.periods ?? [], today, days),
    [data, today, days],
  );

  return (
    <Card
      title="Every minute of every day"
      action={
        <Segmented
          label="How far back"
          value={range}
          onChange={setRange}
          options={RANGE_OPTIONS}
        />
      }
    >
      {isError ? (
        <Notice
          tone="danger"
          actions={<SoftButton onClick={() => refetch()}>Try again</SoftButton>}
        >
          Couldn't get your days.
        </Notice>
      ) : !data ? (
        <Skeleton className="h-96 w-full bg-white/[0.06]" />
      ) : rows.length === 0 ? (
        <EmptyState title="Nothing recorded yet">
          Computer time comes from the activity monitor, sleep and workouts from
          Apple Health, and calls from WhatsApp.
        </EmptyState>
      ) : (
        <div
          className={cn(
            "flex flex-col gap-4 transition-opacity",
            isPlaceholderData && "opacity-50",
          )}
        >
          <Legend kinds={summarizeKinds(rows, today)} />
          <Chart key={range} rows={rows} range={range} />
          <p className="text-12 text-muted">
            Averages are for the days it was recorded. Dark is time nothing was
            recorded.
          </p>
        </div>
      )}
    </Card>
  );
}

function Legend({ kinds }: { kinds: KindSummary[] }) {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-12">
      {kinds.map(({ kind, averageSecs, quietSince }) => (
        <li key={kind} className="flex items-center gap-1.5">
          <span
            aria-hidden
            className="size-2.5 shrink-0 rounded-sm"
            style={{ background: pastel(KIND_META[kind].hue) }}
          />
          <span className="text-soft">{KIND_META[kind].title}</span>
          <span className="tabular-nums text-strong">
            {averageSecs === null ? "-" : fmtDur(averageSecs)}
          </span>
          {quietSince && (
            <span className="text-muted">
              last {format(quietSince, "d MMM")}
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}

function Chart({ rows, range }: { rows: DayRow[]; range: Range }) {
  const { rowHeight, gap, labels } = RANGES[range];
  const height = rows.length * rowHeight;
  const openPage = useOpenPage();
  const plot = useRef<HTMLDivElement>(null);
  const [hovered, setHovered] = useState<Spot | null>(null);
  const [pinned, setPinned] = useState<Spot | null>(null);
  const spot = pinned ?? hovered;

  const paths = useMemo(
    () =>
      KINDS.map((kind) => ({ kind, d: kindPath(rows, kind, rowHeight, gap) })),
    [rows, rowHeight, gap],
  );

  useEffect(() => {
    if (!pinned) return;
    const letGo = (e: Event) => {
      if (e instanceof KeyboardEvent && e.key !== "Escape") return;
      if (e.type === "pointerdown" && plot.current?.contains(e.target as Node))
        return;
      setPinned(null);
    };
    document.addEventListener("pointerdown", letGo);
    document.addEventListener("keydown", letGo);
    return () => {
      document.removeEventListener("pointerdown", letGo);
      document.removeEventListener("keydown", letGo);
    };
  }, [pinned]);

  const spotOf = (e: MouseEvent<SVGSVGElement>): Spot => {
    const box = e.currentTarget.getBoundingClientRect();
    const within = (share: number, count: number) =>
      Math.min(Math.max(share * count, 0), count - 1);
    return {
      row: Math.floor(within((e.clientY - box.top) / box.height, rows.length)),
      minute: within((e.clientX - box.left) / box.width, MINUTES_IN_DAY),
    };
  };

  const openDay = ({ row, minute }: Spot) => {
    const at = new Date(rows[row].date);
    at.setHours(0, minute);
    setSelectedDay(format(dayStartingAt(at, OVERVIEW_DAY_START), "yyyy-MM-dd"));
    openPage("timeline");
  };

  return (
    <div className="flex gap-2">
      <div
        className="relative w-10 shrink-0 text-right text-10 tabular-nums text-muted"
        style={{ height }}
      >
        {rowLabels(rows, labels).map(({ row, text }) => (
          <span
            key={row}
            className="absolute right-0 -translate-y-1/2 whitespace-nowrap"
            style={{ top: (row + 0.5) * rowHeight }}
          >
            {text}
          </span>
        ))}
      </div>
      <div className="min-w-0 flex-1">
        <div ref={plot} className="relative">
          <svg
            role="img"
            aria-label={`${rows.length} days, one row each, from midnight to midnight`}
            viewBox={`0 0 ${MINUTES_IN_DAY} ${height}`}
            preserveAspectRatio="none"
            className="block w-full cursor-pointer rounded-md bg-white/[0.03]"
            style={{ height }}
            onMouseMove={(e) => setHovered(spotOf(e))}
            onMouseLeave={() => setHovered(null)}
            onClick={(e) => setPinned(pinned ? null : spotOf(e))}
          >
            {paths.map(({ kind, d }) => (
              <path
                key={kind}
                d={d}
                data-kind={kind}
                fill={pastel(KIND_META[kind].hue)}
              />
            ))}
            {spot && (
              <rect
                x={0}
                y={spot.row * rowHeight}
                width={MINUTES_IN_DAY}
                height={rowHeight - gap}
                className="pointer-events-none fill-white/20"
              />
            )}
          </svg>
          {spot && (
            <SpotTooltip
              row={rows[spot.row]}
              minute={spot.minute}
              isLow={spot.row > rows.length / 2}
              top={spot.row * rowHeight}
              bottom={height - (spot.row + 1) * rowHeight}
              onOpen={pinned ? () => openDay(pinned) : undefined}
            />
          )}
        </div>
        <div className="relative mt-1.5 h-4 text-10 tabular-nums text-muted">
          {HOURS.map((hour) => (
            <span
              key={hour}
              className={cn(
                "absolute",
                hour === 24 ? "right-0" : hour > 0 && "-translate-x-1/2",
                hour % 6 !== 0 && "max-sm:hidden",
              )}
              style={
                hour === 24 ? undefined : { left: `${(hour / 24) * 100}%` }
              }
            >
              {clock(hour * 60)}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

const TOOLTIP_WIDTH = "13rem";

function SpotTooltip({
  row,
  minute,
  isLow,
  top,
  bottom,
  onOpen,
}: {
  row: DayRow;
  minute: number;
  isLow: boolean;
  top: number;
  bottom: number;
  onOpen?: () => void;
}) {
  const block = blockAt(row, minute);
  const middle = `${(minute / MINUTES_IN_DAY) * 100}%`;
  return (
    <div
      className={cn("absolute z-10", !onOpen && "pointer-events-none")}
      style={{
        width: TOOLTIP_WIDTH,
        left: `clamp(0px, ${middle} - ${TOOLTIP_WIDTH} / 2, 100% - ${TOOLTIP_WIDTH})`,
        ...(isLow
          ? { bottom: `calc(100% - ${top}px + 8px)` }
          : { top: `calc(100% - ${bottom}px + 8px)` }),
      }}
    >
      <ChartTooltip title={format(row.date, "EEEE d MMMM")}>
        {block ? (
          <p className="text-soft">
            {KIND_META[block.kind].title},{" "}
            {fmtDur(Math.max(block.endTs - block.startTs, 60))}
            <span className="block tabular-nums text-muted">
              {clock(block.from)} - {clock(block.to)}
            </span>
          </p>
        ) : (
          <p className="text-soft">
            Nothing recorded
            <span className="block tabular-nums text-muted">
              {clock(minute)}
            </span>
          </p>
        )}
        {onOpen && <LinkButton onClick={onOpen}>Open day</LinkButton>}
      </ChartTooltip>
    </div>
  );
}
