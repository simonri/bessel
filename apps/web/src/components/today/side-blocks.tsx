import {
  getAccountsOverviewOptions,
  getActivitySummaryOptions,
  getDailySleepOptions,
  getTransactionSummaryOptions,
  listActivitySourcesOptions,
  listMemoryEventsOptions,
} from "@bessel/client";
import { useQuery } from "@tanstack/react-query";
import { format } from "date-fns";
import type { ReactNode } from "react";
import {
  isLive,
  STATUS_LABEL,
  toAgentStatus,
  useClaudeSessions,
} from "@/components/claude-sessions/claude-sessions-store";
import { useShowCanvas } from "@/components/claude-sessions/show-canvas-context";
import { StatusDot } from "@/components/claude-sessions/status-dot";
import { useOpenClaudeSession } from "@/components/claude-sessions/use-open-claude-session";
import { eventDays } from "@/components/life/life-events";
import { billsDueSoon } from "@/components/recurring/recurring-utils";
import { UpcomingList } from "@/components/recurring/upcoming-list";
import { useRecurring } from "@/components/recurring/use-recurring";
import { localNightBounds } from "@/components/sleep/sleep-summary";
import { client } from "@/lib/client";
import { isDesktop } from "@/lib/environment";
import { useLocalDay } from "@/lib/local-day";
import { Amount, HideAmountsButton } from "@/lib/privacy";
import { Block } from "./block";
import {
  lifeSoonAndLately,
  screenSentence,
  sleepSentence,
} from "./today-summary";

const BILLS_DAYS = 7;
const SESSIONS_SHOWN = 5;

/** Claude sessions that are running, those waiting for an answer first; a click opens one on the canvas. */
function Sessions() {
  const { sessions } = useClaudeSessions();
  const open = useOpenClaudeSession(useShowCanvas());
  const live = sessions
    .filter((s) => isLive(s.status))
    .sort(
      (a, b) =>
        Number(b.status === "waiting") - Number(a.status === "waiting") ||
        b.createdAt - a.createdAt,
    );
  if (live.length === 0) return null;
  return (
    <Block title="Canvas" page="canvas">
      <ul className="-mx-2 flex flex-col">
        {live.slice(0, SESSIONS_SHOWN).map((session) => (
          <li key={session.key}>
            <button
              type="button"
              onClick={() => open(session)}
              className="flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left transition-colors duration-150 hover:bg-white/[0.05]"
            >
              <StatusDot status={toAgentStatus(session.status)} />
              <span className="min-w-0 flex-1 truncate text-13 text-white/85">
                {session.name}
              </span>
              <span className="shrink-0 text-12 text-white/45">
                {STATUS_LABEL[session.status]}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </Block>
  );
}

export function SessionsBlock() {
  return isDesktop ? <Sessions /> : null;
}

function Figure({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="text-12 text-white/50">{label}</dt>
      <dd className="text-13 font-medium text-white/85">{children}</dd>
    </div>
  );
}

/** What you have, how the month is going, and the bills due this week. */
export function MoneyBlock({ now }: { now: Date }) {
  const today = useLocalDay();
  const { data: overview } = useQuery(getAccountsOverviewOptions({ client }));
  const { data: month } = useQuery(
    getTransactionSummaryOptions({
      client,
      query: { year: now.getFullYear(), month: now.getMonth() + 1 },
    }),
  );
  const { data: recurring } = useRecurring();
  const due = billsDueSoon(recurring?.upcoming ?? [], today, BILLS_DAYS);
  if (!overview?.accounts.length) return null;

  const currency =
    overview.totals.find((t) => t.owner === "personal")?.currency ??
    overview.totals[0]?.currency;
  const net = overview.totals
    .filter((t) => t.currency === currency)
    .reduce((sum, t) => sum + t.net, 0);
  const flow = month?.currencies.find((c) => c.currency === currency);
  return (
    <Block title="Money" page="accounts" action={<HideAmountsButton />}>
      <dl className="flex flex-col gap-1.5">
        {currency && (
          <Figure label="Net worth">
            <Amount
              value={net}
              currency={currency}
              className="text-15 text-white/90"
            />
          </Figure>
        )}
        {flow && (
          <>
            <Figure label={`In, ${format(now, "MMMM")}`}>
              <Amount value={flow.income} currency={flow.currency} />
            </Figure>
            <Figure label={`Out, ${format(now, "MMMM")}`}>
              <Amount value={flow.spending} currency={flow.currency} />
            </Figure>
          </>
        )}
      </dl>
      {due.length > 0 && (
        <div className="mt-3 border-t border-white/[0.06] pt-3">
          <p className="mb-1.5 text-12 text-white/50">Bills this week</p>
          <UpcomingList payments={due} today={today} />
        </div>
      )}
    </Block>
  );
}

/**
 * What's coming up and what happened lately. Today is the page that's open
 * when someone looks over your shoulder, so nothing marked private shows.
 */
export function LifeBlock() {
  const today = useLocalDay();
  const { data } = useQuery(
    listMemoryEventsOptions({ client, query: { diary: false, limit: 40 } }),
  );
  const { soon, lately } = lifeSoonAndLately(data?.events ?? [], today);
  if (soon.length + lately.length === 0) return null;
  return (
    <Block title="Life" page="life">
      {[
        { label: "Coming up", events: soon },
        { label: "Lately", events: lately },
      ]
        .filter(({ events }) => events.length > 0)
        .map(({ label, events }) => (
          <section key={label} aria-label={label} className="not-first:mt-3">
            <p className="mb-1 text-12 text-white/45">{label}</p>
            <ul className="flex flex-col gap-1.5">
              {events.map((event) => (
                <li
                  key={event.id}
                  className="flex items-center justify-between gap-3"
                >
                  <span className="min-w-0 text-13 text-white/85">
                    {event.title}
                  </span>
                  <span className="shrink-0 text-12 text-white/45 tabular-nums">
                    {eventDays(event)}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ))}
    </Block>
  );
}

/** Last night and the screen so far, each only when there's something recorded. */
export function DayBlock({ now }: { now: Date }) {
  const tzName = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const [nightStart, nightEnd] = localNightBounds(now);
  const { data: sleep } = useQuery(
    getDailySleepOptions({
      client,
      query: { start_ts: nightStart, end_ts: nightEnd, tz_name: tzName },
    }),
  );
  const { data: sources } = useQuery(listActivitySourcesOptions({ client }));
  const source = sources?.sources[0];
  const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const { data: screen } = useQuery({
    ...getActivitySummaryOptions({
      client,
      query: {
        start_ts: Math.floor(dayStart.getTime() / 1000),
        // Whole minutes keep the query key steady between clock ticks.
        end_ts: Math.floor(now.getTime() / 60_000) * 60,
        source: source ?? "",
      },
    }),
    enabled: !!source,
  });
  const night = sleep?.nights.find((n) => n.date === format(now, "yyyy-MM-dd"));
  const lines = [
    night && night.asleep_secs > 0 && sleepSentence(night),
    screen && screen.total_active_secs > 0 && screenSentence(screen),
  ].filter((line): line is string => !!line);
  if (lines.length === 0) return null;
  return (
    <Block title="Day" page="timeline">
      <div className="flex flex-col gap-1 text-13 text-white/75">
        {lines.map((line) => (
          <p key={line}>{line}</p>
        ))}
      </div>
    </Block>
  );
}
