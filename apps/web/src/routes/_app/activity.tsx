import {
  getActivitySummaryOptions,
  getDailyActivityOptions,
  getIntradayActivityOptions,
  listActivitySourcesOptions,
} from "@bessel/client";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@bessel/ui/components/select";
import { Skeleton } from "@bessel/ui/components/skeleton";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { addDays, format, isSameDay, parseISO, subDays } from "date-fns";
import {
  activitySentence,
  prettyAppName,
  screenLane,
  sessionsFromBuckets,
  usualSecs,
  weekEndingOn,
} from "@/components/activity/activity-insights";
import { AppBreakdown } from "@/components/activity/app-breakdown";
import { DayRhythm } from "@/components/activity/day-rhythm";
import { WeekStrip } from "@/components/activity/week-strip";
import { ConnectInSettings } from "@/components/connect-in-settings";
import { DayNav } from "@/components/timeline/day-nav";
import { DayRibbon } from "@/components/timeline/day-ribbon";
import { Card, PageHeader, SectionLabel } from "@/components/ui-kit";
import { useSettings } from "@/hooks/use-settings";
import { client } from "@/lib/client";
import { isDesktop } from "@/lib/environment";
import {
  setSelectedDay,
  setSelectedSource,
  useSelectedDay,
  useSelectedSource,
} from "@/lib/selected-day";
import { localDayBounds } from "./-activity-utils";
import { YearGrid, yearGridRange } from "./-year-grid";

export const Route = createFileRoute("/_app/activity")({
  component: ActivityPage,
});

function ActivityPage() {
  const today = new Date();
  const selectedDay = useSelectedDay();
  const date = selectedDay ? parseISO(selectedDay) : today;
  const setDate = (d: Date) =>
    setSelectedDay(isSameDay(d, today) ? null : format(d, "yyyy-MM-dd"));
  const source = useSelectedSource();
  const { settings } = useSettings();

  const mapName = (name: string) => {
    const match = settings.activityMappings.find(
      (m) => m.from && m.from === name,
    );
    return match?.to || prettyAppName(name);
  };

  const isCurrentDay = isSameDay(date, today);

  const { data: sourcesData } = useQuery({
    ...listActivitySourcesOptions({ client }),
  });
  const sources = sourcesData?.sources ?? [];
  const activeSource = source ?? sources[0] ?? null;

  // Daily detail for selected date
  const [startTs, endTs] = localDayBounds(date);
  const { data: summary, isLoading } = useQuery({
    ...getActivitySummaryOptions({
      client,
      query: { start_ts: startTs, end_ts: endTs, source: activeSource! },
    }),
    enabled: !!activeSource,
    placeholderData: keepPreviousData,
  });

  const { data: intradayData } = useQuery({
    ...getIntradayActivityOptions({
      client,
      query: {
        start_ts: startTs,
        end_ts: endTs,
        source: activeSource!,
        bucket_mins: 15,
      },
    }),
    enabled: !!activeSource,
    placeholderData: keepPreviousData,
  });

  const tzName = Intl.DateTimeFormat().resolvedOptions().timeZone;

  const [yearRangeStart, yearRangeEnd] = yearGridRange(today);

  const { data: yearDailyData } = useQuery({
    ...getDailyActivityOptions({
      client,
      query: {
        start_ts: yearRangeStart,
        end_ts: yearRangeEnd,
        source: activeSource!,
        tz_name: tzName,
      },
    }),
    enabled: !!activeSource,
  });

  const daySummary = summary && summary.total_active_secs > 0 ? summary : null;
  const totalSecs = daySummary?.total_active_secs ?? 0;
  const days = yearDailyData?.days ?? [];
  const usual = usualSecs(days, date);
  const sessions = sessionsFromBuckets(
    intradayData?.buckets ?? [],
    intradayData?.bucket_mins ?? 15,
    startTs,
  );
  const topApp = daySummary?.apps[0]
    ? mapName(daySummary.apps[0].app_class)
    : null;
  const sentence = activitySentence({
    totalSecs,
    usual,
    topApp,
    isToday: isCurrentDay,
  });

  return (
    <div className="@container mx-auto flex w-full max-w-6xl flex-col gap-6">
      <PageHeader
        title={isCurrentDay ? "Today" : format(date, "EEEE d MMMM")}
        summary={
          sources.length === 0 && sourcesData
            ? "See where your hours go, one day at a time."
            : summary
              ? sentence
              : "\u00a0"
        }
      >
        {sources.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            {sources.length > 1 && (
              <Select
                value={activeSource ?? ""}
                onValueChange={(v) => setSelectedSource(v)}
              >
                <SelectTrigger
                  size="default"
                  aria-label="Computer"
                  className="w-auto min-w-0 gap-1.5"
                >
                  <SelectValue placeholder="Select machine" />
                </SelectTrigger>
                <SelectContent>
                  {sources.map((s) => (
                    <SelectItem key={s} value={s}>
                      {s}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            <DayNav
              onPrev={() => setDate(subDays(date, 1))}
              onNext={() => setDate(addDays(date, 1))}
              nextDisabled={isCurrentDay}
              onLatest={isCurrentDay ? undefined : () => setDate(today)}
            />
          </div>
        )}
      </PageHeader>

      {!sourcesData ? (
        <div className="flex flex-col gap-3">
          <Skeleton className="h-24 w-full rounded-xl bg-white/[0.05]" />
          <Skeleton className="h-28 w-full rounded-xl bg-white/[0.05]" />
        </div>
      ) : sources.length === 0 ? (
        <Card className="flex flex-col items-center gap-2 py-12 text-center">
          <p className="text-13 font-medium text-white/85">
            No screen time yet
          </p>
          <p className="max-w-sm text-12 leading-relaxed text-white/50">
            Turn on the activity monitor in the Bessel desktop app, and Bessel
            will show where your hours go.
          </p>
          {isDesktop && (
            <ConnectInSettings label="Set up the monitor" page="monitor" />
          )}
        </Card>
      ) : (
        <>
          <Card label="The day">
            {sessions.length > 0 ? (
              <DayRibbon
                date={date}
                lanes={[screenLane(sessions, totalSecs)]}
                startTs={startTs}
                endTs={endTs}
                nowTs={isCurrentDay ? Date.now() / 1000 : null}
              />
            ) : (
              <p className="py-6 text-center text-12 text-white/45">
                {isCurrentDay ? "Nothing yet today" : "No screen time this day"}
              </p>
            )}
          </Card>

          <div className="grid gap-x-3 gap-y-6 @4xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
            <section className="min-w-0">
              <SectionLabel>Where the time went</SectionLabel>
              {isLoading && !summary ? (
                <Card className="flex flex-col gap-3">
                  {[1, 2, 3, 4, 5].map((row) => (
                    <Skeleton
                      key={row}
                      className="h-7 w-full bg-white/[0.05]"
                    />
                  ))}
                </Card>
              ) : daySummary ? (
                <AppBreakdown apps={daySummary.apps} displayName={mapName} />
              ) : (
                <Card className="text-center text-12 text-white/45">
                  No apps used this day.
                </Card>
              )}
            </section>
            <section className="flex min-w-0 flex-col">
              <SectionLabel>Compared to the week</SectionLabel>
              <div className="flex flex-col gap-3">
                <WeekStrip
                  days={weekEndingOn(days, date, today)}
                  usual={usual}
                  onSelect={setDate}
                />
                <DayRhythm sessions={sessions} isToday={isCurrentDay} />
              </div>
            </section>
          </div>

          <section>
            <SectionLabel>Your {today.getFullYear()}</SectionLabel>
            <Card>
              <YearGrid
                year={today.getFullYear()}
                items={days}
                getDate={(d) => d.date}
                getValue={(d) => d.active_secs}
                color="var(--color-primary-500)"
                emptyLabel="No screen time"
                selectedDate={date}
                today={today}
                onSelectDay={setDate}
              />
            </Card>
          </section>
        </>
      )}
    </div>
  );
}
