import { fmtDur } from "@/routes/_app/-activity-utils";
import {
  compareToUsual,
  eveningMinutes,
  formatEveningClock,
} from "./sleep-summary";

function Figure({
  label,
  value,
  usual,
}: {
  label: string;
  value: string;
  usual: string | null;
}) {
  return (
    <div className="min-w-0">
      <dt className="text-12 text-white/50">{label}</dt>
      <dd className="mt-0.5">
        <span className="type-metric text-white/90">{value}</span>
        {usual && <span className="ml-2 text-12 text-white/40">{usual}</span>}
      </dd>
    </div>
  );
}

/** How long, from when to when, each beside what's usual. */
export function NightTimes({
  asleepSecs,
  usualAsleepSecs,
  onset,
  wake,
  usualBedtime,
  usualWake,
}: {
  asleepSecs: number;
  usualAsleepSecs: number | null;
  onset: string | null;
  wake: string | null;
  usualBedtime: number | null;
  usualWake: number | null;
}) {
  const bed = onset ? eveningMinutes(onset) : null;
  const up = wake ? eveningMinutes(wake) : null;
  const usually = (minutes: number | null) =>
    minutes === null ? null : `usually ${formatEveningClock(minutes)}`;
  return (
    <dl className="flex flex-wrap gap-x-10 gap-y-3">
      <Figure
        label="Asleep"
        value={fmtDur(asleepSecs)}
        usual={compareToUsual(asleepSecs, usualAsleepSecs) ?? null}
      />
      {bed !== null && (
        <Figure
          label="Fell asleep"
          value={formatEveningClock(bed)}
          usual={usually(usualBedtime)}
        />
      )}
      {up !== null && (
        <Figure
          label="Woke up"
          value={formatEveningClock(up)}
          usual={usually(usualWake)}
        />
      )}
    </dl>
  );
}
