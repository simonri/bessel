import { format } from "date-fns";
import { Card } from "@/components/ui-kit";
import { fmtDur } from "@/routes/_app/-activity-utils";
import { longestSession, type Session } from "./activity-insights";

function clock(ts: number): string {
  return format(new Date(ts * 1000), "HH:mm");
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-3 text-12">
      <dt className="text-white/50">{label}</dt>
      <dd className="font-medium tabular-nums text-white/85">{value}</dd>
    </div>
  );
}

/** When the day at the computer started and ended, and how it was split up. */
export function DayRhythm({
  sessions,
  isToday,
}: {
  sessions: readonly Session[];
  isToday: boolean;
}) {
  const longest = longestSession(sessions);
  if (!longest) return null;
  return (
    <Card label="How the day went">
      <dl className="flex flex-col gap-2">
        <Row label="Started" value={clock(sessions[0].startTs)} />
        <Row
          label={isToday ? "Latest" : "Ended"}
          value={clock(sessions[sessions.length - 1].endTs)}
        />
        <Row
          label="Longest stretch"
          value={fmtDur(longest.endTs - longest.startTs)}
        />
        <Row label="Breaks" value={String(sessions.length - 1)} />
      </dl>
    </Card>
  );
}
