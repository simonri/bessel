import {
  getDailySleepOptions,
  getSleepSummaryOptions,
  getTimelineOptions,
} from "@bessel/client";
import { Skeleton } from "@bessel/ui/components/skeleton";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { addDays, format, isSameDay, parseISO, subDays } from "date-fns";
import { NightChart } from "@/components/sleep/night-chart";
import { NightTimes } from "@/components/sleep/night-times";
import { NoSleepYet } from "@/components/sleep/no-sleep-yet";
import { RhythmChart } from "@/components/sleep/rhythm-chart";
import {
  consistencyLabel,
  localNightBounds,
  nightMood,
  rhythmStats,
} from "@/components/sleep/sleep-summary";
import { StageBreakdown } from "@/components/sleep/stage-breakdown";
import { DayNav } from "@/components/timeline/day-nav";
import { PageHeader, SectionLabel } from "@/components/ui-kit";
import { client } from "@/lib/client";
import { setSelectedDay, useSelectedDay } from "@/lib/selected-day";
import { fmtDur } from "./-activity-utils";
import { STAGE_META, STAGE_ORDER } from "./-sleep-utils";
import { YearGrid, yearGridRange } from "./-year-grid";

export const Route = createFileRoute("/_app/sleep")({
  component: SleepPage,
});

const RHYTHM_NIGHTS = 14;
const SKELETON_ROWS = ["awake", "rem", "core", "deep"];
const CARD = "rounded-2xl bg-white/[0.04] p-4 ring-1 ring-white/[0.06]";

function SleepPage() {
  const today = new Date();
  const selectedDay = useSelectedDay();
  const date = selectedDay ? parseISO(selectedDay) : today;
  const setDate = (d: Date) =>
    setSelectedDay(isSameDay(d, today) ? null : format(d, "yyyy-MM-dd"));
  const isCurrentDay = isSameDay(date, today);
  const tzName = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const dateKey = format(date, "yyyy-MM-dd");

  const [startTs, endTs] = localNightBounds(date);
  const { data: summary, isLoading } = useQuery({
    ...getSleepSummaryOptions({
      client,
      query: { start_ts: startTs, end_ts: endTs, tz_name: tzName },
    }),
    placeholderData: keepPreviousData,
  });

  // The timeline's sleep lane carries every stage segment of the night,
  // which is what the hypnogram draws.
  const { data: nightTimeline } = useQuery({
    ...getTimelineOptions({
      client,
      query: { start_ts: startTs, end_ts: endTs },
    }),
    placeholderData: keepPreviousData,
  });

  const rhythmDays = Array.from({ length: RHYTHM_NIGHTS }, (_, i) =>
    subDays(date, RHYTHM_NIGHTS - 1 - i),
  );
  const { data: recent } = useQuery({
    ...getDailySleepOptions({
      client,
      query: {
        start_ts: localNightBounds(rhythmDays[0])[0],
        end_ts: endTs,
        tz_name: tzName,
      },
    }),
    placeholderData: keepPreviousData,
  });

  const [yearRangeStart, yearRangeEnd] = yearGridRange(today);
  const { data: yearDailyData } = useQuery({
    ...getDailySleepOptions({
      client,
      query: {
        start_ts: yearRangeStart,
        end_ts: yearRangeEnd,
        tz_name: tzName,
      },
    }),
  });

  const recentNights = recent?.nights ?? [];
  const thisNight = recentNights.find((n) => n.date === dateKey) ?? null;
  // "Usual" is the other nights in the window, so tonight doesn't pull the
  // average toward itself.
  const usual = rhythmStats(recentNights.filter((n) => n.date !== dateKey));
  const rhythm = rhythmStats(recentNights);

  const stages = STAGE_ORDER.map((key) => {
    const s = summary?.stages.find((x) => x.stage === key);
    return s && s.secs > 0
      ? { key: key as string, secs: s.secs, percentage: s.percentage }
      : null;
  }).filter((s): s is NonNullable<typeof s> => s !== null);
  const night = summary && summary.total_asleep_secs > 0 ? summary : null;
  const sleepSegments = (
    nightTimeline?.lanes.find((l) => l.key === "sleep")?.segments ?? []
  ).filter((s) => s.label in STAGE_META);

  const sentence = night
    ? `You slept ${fmtDur(night.total_asleep_secs)} - ${nightMood(night.total_asleep_secs)}`
    : "No sleep recorded for this night.";

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-5">
      <PageHeader
        title={isCurrentDay ? "Last night" : format(date, "EEEE d MMMM")}
        summary={sentence}
      >
        <DayNav
          onPrev={() => setDate(subDays(date, 1))}
          onNext={() => setDate(addDays(date, 1))}
          nextDisabled={isCurrentDay}
          latestLabel="Last night"
          onLatest={isCurrentDay ? undefined : () => setDate(today)}
        />
      </PageHeader>

      <section aria-label="The night">
        {isLoading && !summary ? (
          <div className={`${CARD} space-y-2.5`}>
            {SKELETON_ROWS.map((row) => (
              <Skeleton key={row} className="h-5 w-full bg-white/[0.06]" />
            ))}
          </div>
        ) : !night ? (
          <NoSleepYet className={CARD} />
        ) : (
          <div className={`${CARD} @container flex flex-col gap-5`}>
            <NightTimes
              asleepSecs={night.total_asleep_secs}
              usualAsleepSecs={usual.avgAsleepSecs}
              onset={thisNight?.sleep_onset ?? null}
              wake={thisNight?.wake_time ?? null}
              usualBedtime={usual.avgBedtime}
              usualWake={usual.avgWake}
            />
            <NightChart segments={sleepSegments} />
            <StageBreakdown stages={stages} />
          </div>
        )}
      </section>

      {rhythm.nights > 1 && (
        <section>
          <SectionLabel>Your rhythm</SectionLabel>
          <div className={`${CARD} flex flex-col gap-4`}>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <p className="text-13 font-medium text-white/80">
                {consistencyLabel(rhythm.bedtimeSpread)}
              </p>
              <p className="text-11 text-white/45">
                Last {RHYTHM_NIGHTS} nights - usually{" "}
                {rhythm.avgAsleepSecs !== null &&
                  fmtDur(Math.round(rhythm.avgAsleepSecs))}
              </p>
            </div>
            <RhythmChart
              days={rhythmDays}
              nights={recentNights}
              selected={date}
              avgBedtime={rhythm.avgBedtime}
              avgWake={rhythm.avgWake}
              onSelect={setDate}
            />
          </div>
        </section>
      )}

      <section>
        <SectionLabel>{today.getFullYear()}</SectionLabel>
        <div className={CARD}>
          <YearGrid
            year={today.getFullYear()}
            items={yearDailyData?.nights ?? []}
            getDate={(n) => n.date}
            getValue={(n) => n.asleep_secs}
            color="oklch(0.78 0.09 290)"
            emptyLabel="No sleep data"
            selectedDate={date}
            today={today}
            onSelectDay={setDate}
          />
        </div>
      </section>
    </div>
  );
}
