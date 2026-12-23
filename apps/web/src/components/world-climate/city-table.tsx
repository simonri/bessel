import { ArrowDown, ArrowUp } from "lucide-react";
import { useMemo, useState } from "react";
import { Panel } from "@/components/ui-kit";
import { cn } from "@/lib/utils";
import {
  ADVISORY_LABEL,
  type AdvisoryLevel,
  AIRBNB_LABEL,
  type AirbnbRule,
  type ClimatePoint,
  type CountryFacts,
  formatRent,
  formatSalary,
  formatSeaDistance,
  formatTemp,
  formatTourism,
  hdiTier,
  MALARIA_LABEL,
  type MalariaRisk,
  malariaRisk,
  NO_FACTS,
  placeKey,
  RIDES_LABEL,
  type Rides,
  TAP_WATER_LABEL,
  tempColor,
  VISA_LABEL,
  type VisaEntry,
} from "./climate-scale";
import { type CityScore, describeScore, scoreColor } from "./world-score";

type SortKey =
  | "city"
  | "score"
  | "rain"
  | "humidity"
  | "cloud"
  | "population"
  | "density"
  | "air"
  | "sea"
  | "distance"
  | "salary"
  | "rent"
  | "internet"
  | "scene"
  | "beaches"
  | "tourism"
  | "rides"
  | "storms"
  | "water"
  | "hdi"
  | "malaria"
  | "advisory"
  | "homicides"
  | "visa"
  | "airbnb";

const COLUMNS: { key: SortKey; label: string; numeric: boolean }[] = [
  { key: "city", label: "City", numeric: false },
  { key: "score", label: "Score", numeric: true },
  { key: "air", label: "Air", numeric: true },
  { key: "sea", label: "Sea", numeric: true },
  { key: "rain", label: "Rain", numeric: true },
  { key: "humidity", label: "Humidity", numeric: true },
  { key: "cloud", label: "Cloud", numeric: true },
  { key: "storms", label: "Storms", numeric: true },
  { key: "distance", label: "To the sea", numeric: true },
  { key: "population", label: "Population", numeric: true },
  { key: "density", label: "Density", numeric: true },
  { key: "salary", label: "Salary", numeric: true },
  { key: "rent", label: "Rent", numeric: true },
  { key: "internet", label: "Internet", numeric: true },
  { key: "scene", label: "Cafés", numeric: true },
  { key: "beaches", label: "Beaches", numeric: true },
  { key: "tourism", label: "Tourism", numeric: true },
  { key: "rides", label: "Taxi app", numeric: false },
  { key: "water", label: "Tap water", numeric: false },
  { key: "hdi", label: "HDI", numeric: true },
  { key: "malaria", label: "Malaria", numeric: false },
  { key: "advisory", label: "Advisory", numeric: false },
  { key: "homicides", label: "Homicides", numeric: true },
  { key: "visa", label: "Visa", numeric: false },
  { key: "airbnb", label: "Airbnb", numeric: false },
];

/** Columns that read best smallest first; the rest start with the largest. */
const ASCENDING_FIRST = new Set<SortKey>([
  "city",
  "distance",
  "water",
  "malaria",
  "advisory",
  "homicides",
  "visa",
  "airbnb",
  "rain",
  "humidity",
  "cloud",
  "storms",
  "rent",
]);

const AIRBNB_ORDER: AirbnbRule["status"][] = [
  "allowed",
  "restricted",
  "banned",
  "unavailable",
];

const AIRBNB_TONE: Record<AirbnbRule["status"], string> = {
  allowed: "text-soft",
  restricted: "text-warning",
  banned: "text-danger",
  unavailable: "text-muted",
};

const ADVISORY_TONE: Record<AdvisoryLevel, string> = {
  1: "text-soft",
  2: "text-soft",
  3: "text-warning",
  4: "text-danger",
};

const VISA_ORDER: VisaEntry[] = ["free", "arrival", "eta", "evisa", "required"];

const VISA_TONE: Record<VisaEntry, string> = {
  free: "text-success",
  arrival: "text-soft",
  eta: "text-soft",
  evisa: "text-soft",
  required: "text-warning",
};

const RIDES_ORDER: Rides["status"][] = ["yes", "limited", "no"];

const RIDES_TONE: Record<Rides["status"], string> = {
  yes: "text-normal",
  limited: "text-warning",
  no: "text-danger",
};

const MALARIA_TONE: Record<MalariaRisk, string> = {
  none: "text-soft",
  low: "text-soft",
  moderate: "text-warning",
  high: "text-danger",
};

function sortValue(
  point: ClimatePoint,
  facts: CountryFacts,
  score: CityScore | undefined,
  key: SortKey,
  month: number,
): string | number | null {
  switch (key) {
    case "score":
      return score?.total ?? null;
    case "rain":
      return point.rainMm[month];
    case "humidity":
      return point.humidity[month];
    case "cloud":
      return point.cloud[month];
    case "population":
      return point.population ?? null;
    case "density":
      return point.densityKm2 ?? null;
    case "air":
      return point.temps[month];
    case "sea":
      return point.seaTemps[month];
    case "distance":
      return point.seaKm;
    case "storms":
      return point.storms[month];
    case "rent":
      return point.rent?.usd ?? null;
    case "internet":
      return point.internet?.downMbps ?? null;
    case "scene":
      return point.scene?.cafes ?? null;
    case "beaches":
      return point.beaches;
    case "tourism":
      return facts.tourism?.usd ?? null;
    case "rides":
      return point.rides ? RIDES_ORDER.indexOf(point.rides.status) : null;
    case "salary":
      return facts.salary?.usd ?? null;
    case "water":
      return facts.tapWater === null ? null : facts.tapWater === "safe" ? 0 : 1;
    case "hdi":
      return facts.hdi;
    case "malaria":
      return facts.malaria;
    case "advisory":
      return facts.advisory;
    case "homicides":
      return facts.homicides;
    case "visa":
      return facts.visa ? VISA_ORDER.indexOf(facts.visa.entry) : null;
    case "airbnb":
      return AIRBNB_ORDER.indexOf(point.airbnb.status);
    default:
      return point.name ?? "";
  }
}

/** "1.3M", "540k", "30k". */
function formatPopulation(people: number): string {
  if (people >= 1_000_000) return `${(people / 1_000_000).toFixed(1)}M`;
  return `${Math.round(people / 1000)}k`;
}

function TempChip({ celsius }: { celsius: number }) {
  return (
    <span
      className="inline-flex h-6 min-w-14 items-center justify-center rounded-sm px-1.5 text-11 font-medium text-black/75"
      style={{ background: tempColor(celsius) }}
    >
      {formatTemp(celsius)}
    </span>
  );
}

/** Every city with its air and sea temperature in `month`, how far the sea
 *  is, and its country's salary, tap water and Airbnb rules. */
export function CityTable({
  points,
  countries,
  scores,
  month,
  query,
}: {
  points: ClimatePoint[];
  countries: Record<string, CountryFacts>;
  /** Each place's score for `month`, by placeKey. */
  scores: Map<string, CityScore>;
  month: number;
  query: string;
}) {
  const [sort, setSort] = useState<{ key: SortKey; descending: boolean }>({
    key: "score",
    descending: true,
  });

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const direction = sort.descending ? -1 : 1;
    const value = (p: ClimatePoint) =>
      sortValue(
        p,
        countries[p.country] ?? NO_FACTS,
        scores.get(placeKey(p)),
        sort.key,
        month,
      );
    return points
      .filter(
        (p) =>
          p.name &&
          (!q ||
            p.name.toLowerCase().includes(q) ||
            p.country.toLowerCase().includes(q)),
      )
      .sort((a, b) => {
        const x = value(a);
        const y = value(b);
        // Missing data sorts last whichever way the column runs.
        if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
        return (
          direction *
          (typeof x === "string"
            ? x.localeCompare(y as string)
            : x - (y as number))
        );
      });
  }, [points, countries, scores, month, query, sort]);

  const sortBy = (key: SortKey) =>
    setSort((current) =>
      current.key === key
        ? { key, descending: !current.descending }
        : { key, descending: !ASCENDING_FIRST.has(key) },
    );

  return (
    <Panel className="divide-y-0 overflow-x-auto">
      <table className="w-full min-w-[2520px] border-collapse text-12 tabular-nums">
        <thead>
          <tr className="text-muted">
            {COLUMNS.map(({ key, label, numeric }) => {
              const active = sort.key === key;
              const Arrow = sort.descending ? ArrowDown : ArrowUp;
              return (
                <th
                  key={key}
                  aria-sort={
                    active
                      ? sort.descending
                        ? "descending"
                        : "ascending"
                      : undefined
                  }
                  className={cn(
                    "px-4 py-1.5 font-medium",
                    numeric ? "text-right" : "text-left",
                  )}
                >
                  <button
                    type="button"
                    onClick={() => sortBy(key)}
                    className={cn(
                      "inline-flex h-7 items-center gap-1 rounded-md transition-colors duration-150 hover:text-normal",
                      active && "text-strong",
                    )}
                  >
                    {label}
                    {active && <Arrow className="size-3" />}
                  </button>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {rows.map((p) => {
            const facts = countries[p.country] ?? NO_FACTS;
            const score = scores.get(placeKey(p));
            return (
              <tr key={placeKey(p)} className="border-t border-white/[0.07]">
                <th scope="row" className="px-4 py-1.5 text-left font-normal">
                  <span className="text-strong">{p.name}</span>
                  <span className="text-muted"> - {p.country}</span>
                </th>
                <td className="px-4 py-1 text-right">
                  {score && (
                    <span
                      title={describeScore(score)}
                      className="inline-flex h-6 min-w-9 items-center justify-center rounded-sm px-1.5 type-badge text-black/80"
                      style={{ background: scoreColor(score.total) }}
                    >
                      {score.total}
                    </span>
                  )}
                </td>
                <td className="px-4 py-1 text-right">
                  <TempChip celsius={p.temps[month]} />
                </td>
                <td className="px-4 py-1 text-right">
                  <TempChip celsius={p.seaTemps[month]} />
                </td>
                <td className="px-4 py-1.5 text-right text-normal">
                  {p.rainMm[month]} mm
                </td>
                <td className="px-4 py-1.5 text-right text-normal">
                  {p.humidity[month]}%
                </td>
                <td className="px-4 py-1.5 text-right text-normal">
                  {p.cloud[month]}%
                </td>
                <td
                  className={cn(
                    "px-4 py-1.5 text-right",
                    p.storms[month] >= 0.2
                      ? "text-warning"
                      : p.storms[month] > 0
                        ? "text-normal"
                        : "text-muted",
                  )}
                  title="Share of years with a tropical storm within 150 km this month"
                >
                  {Math.round(p.storms[month] * 100)}%
                </td>
                <td className="px-4 py-1.5 text-right text-normal">
                  {formatSeaDistance(p.seaKm)}
                </td>
                <td
                  className={cn(
                    "px-4 py-1.5 text-right",
                    p.population ? "text-normal" : "text-muted",
                  )}
                >
                  {p.population ? formatPopulation(p.population) : "No data"}
                </td>
                <td
                  className={cn(
                    "px-4 py-1.5 text-right",
                    p.densityKm2 ? "text-normal" : "text-muted",
                  )}
                >
                  {p.densityKm2
                    ? `${p.densityKm2.toLocaleString("en-US")}/km²`
                    : "No data"}
                </td>
                <td
                  className={cn(
                    "px-4 py-1.5 text-right",
                    facts.salary ? "text-normal" : "text-muted",
                  )}
                  title={
                    facts.salary
                      ? `${p.country}, ${facts.salary.year}${facts.salary.basis === "estimate" ? " - estimated from gross earnings" : ""}`
                      : undefined
                  }
                >
                  {formatSalary(facts.salary)}
                </td>
                <td
                  className={cn(
                    "px-4 py-1.5 text-right",
                    p.rent ? "text-normal" : "text-muted",
                  )}
                  title={
                    p.rent?.basis === "estimate"
                      ? "Estimated from the country's price level"
                      : p.rent
                        ? "Median Airbnb home for stays of a month or more"
                        : undefined
                  }
                >
                  {formatRent(p.rent)}
                </td>
                <td
                  className={cn(
                    "px-4 py-1.5 text-right",
                    !p.internet
                      ? "text-muted"
                      : Math.min(p.internet.downMbps, p.internet.upMbps * 4) <
                          50
                        ? "text-warning"
                        : "text-normal",
                  )}
                  title={
                    p.internet
                      ? `${p.internet.upMbps} Mbit/s up, ${p.internet.latencyMs} ms (${p.internet.kind})`
                      : undefined
                  }
                >
                  {p.internet ? `${p.internet.downMbps} Mbit/s` : "No data"}
                </td>
                <td
                  className={cn(
                    "px-4 py-1.5 text-right",
                    p.scene ? "text-normal" : "text-muted",
                  )}
                  title={
                    p.scene
                      ? `${p.scene.coworking} coworking spaces within 5 km`
                      : undefined
                  }
                >
                  {p.scene ? p.scene.cafes.toLocaleString("en-US") : "No data"}
                </td>
                <td
                  className={cn(
                    "px-4 py-1.5 text-right",
                    p.beaches === null
                      ? "text-muted"
                      : p.beaches === 0
                        ? "text-warning"
                        : "text-normal",
                  )}
                  title={
                    p.beaches === null ? undefined : "Beaches within 15 km"
                  }
                >
                  {p.beaches === null ? "No data" : p.beaches}
                </td>
                <td
                  className={cn(
                    "px-4 py-1.5 text-right",
                    facts.tourism === null ? "text-muted" : "text-normal",
                  )}
                  title={
                    facts.tourism
                      ? `What tourists spend in ${p.country} a year, before COVID${facts.tourism.basis === "estimate" ? " - estimated from arrivals" : ""}`
                      : undefined
                  }
                >
                  {formatTourism(facts.tourism)}
                </td>
                <td
                  className={cn(
                    "px-4 py-1.5",
                    p.rides ? RIDES_TONE[p.rides.status] : "text-muted",
                  )}
                  title={p.rides?.note}
                >
                  {!p.rides
                    ? "No data"
                    : p.rides.apps.length > 0
                      ? p.rides.apps.join(", ")
                      : RIDES_LABEL[p.rides.status]}
                </td>
                <td
                  className={cn(
                    "px-4 py-1.5",
                    facts.tapWater === "safe"
                      ? "text-success"
                      : facts.tapWater === "unsafe"
                        ? "text-soft"
                        : "text-muted",
                  )}
                >
                  {facts.tapWater ? TAP_WATER_LABEL[facts.tapWater] : "No data"}
                </td>
                <td
                  className={cn(
                    "px-4 py-1.5 text-right",
                    facts.hdi === null ? "text-muted" : "text-normal",
                  )}
                  title={facts.hdi === null ? undefined : hdiTier(facts.hdi)}
                >
                  {facts.hdi === null ? "No data" : facts.hdi.toFixed(3)}
                </td>
                <td
                  className={cn(
                    "px-4 py-1.5",
                    facts.malaria === null
                      ? "text-muted"
                      : MALARIA_TONE[malariaRisk(facts.malaria)],
                  )}
                  title={
                    facts.malaria
                      ? `${facts.malaria} cases per 1,000 people a year in ${p.country}`
                      : undefined
                  }
                >
                  {facts.malaria === null
                    ? "No data"
                    : MALARIA_LABEL[malariaRisk(facts.malaria)]}
                </td>
                <td
                  className={cn(
                    "px-4 py-1.5",
                    facts.advisory === null
                      ? "text-muted"
                      : ADVISORY_TONE[facts.advisory],
                  )}
                  title={
                    facts.advisory === null
                      ? undefined
                      : ADVISORY_LABEL[facts.advisory]
                  }
                >
                  {facts.advisory === null
                    ? "No data"
                    : `Level ${facts.advisory}`}
                </td>
                <td
                  className={cn(
                    "px-4 py-1.5 text-right",
                    facts.homicides === null ? "text-muted" : "text-normal",
                  )}
                  title={
                    facts.homicides === null
                      ? undefined
                      : `Per 100,000 people a year in ${p.country}`
                  }
                >
                  {facts.homicides === null ? "No data" : facts.homicides}
                </td>
                <td
                  className={cn(
                    "px-4 py-1.5",
                    facts.visa ? VISA_TONE[facts.visa.entry] : "text-muted",
                  )}
                  title={
                    facts.visa?.days
                      ? `Up to ${facts.visa.days} days with a Swedish passport`
                      : undefined
                  }
                >
                  {facts.visa ? VISA_LABEL[facts.visa.entry] : "No data"}
                </td>
                <td
                  className={cn("px-4 py-1.5", AIRBNB_TONE[p.airbnb.status])}
                  title={p.airbnb.note}
                >
                  {AIRBNB_LABEL[p.airbnb.status]}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {rows.length === 0 && (
        <p className="px-4 py-6 text-center text-12 text-muted">
          No city matches that.
        </p>
      )}
    </Panel>
  );
}
