import { AlertCircle, CalendarClock, CalendarDays, Sun } from "lucide-react";
import { ClaudeIcon } from "@/components/canvas/brand-icons";
import type { WhenKey } from "./today-groups";

/** A ring partly filled, like a status that's that far along. */
function ProgressCircle({ fraction }: { fraction: number }) {
  const r = 4;
  const c = 2 * Math.PI * r;
  return (
    <svg viewBox="0 0 16 16" aria-hidden className="size-4">
      <circle
        cx="8"
        cy="8"
        r="6.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
      />
      <circle
        cx="8"
        cy="8"
        r={r}
        fill="none"
        stroke="currentColor"
        strokeWidth={r * 2}
        strokeDasharray={`${c * fraction} ${c}`}
        transform="rotate(-90 8 8)"
      />
    </svg>
  );
}

function DashedCircle() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden className="size-4">
      <circle
        cx="8"
        cy="8"
        r="6.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeDasharray="2.6 2.4"
      />
    </svg>
  );
}

/** How each group of the task list looks: a status icon in its colour. */
export const WHEN_STYLE: Record<
  WhenKey,
  { icon: React.ReactNode; color: string }
> = {
  doing: {
    icon: <ProgressCircle fraction={0.5} />,
    color: "text-amber-400",
  },
  review: {
    icon: <ProgressCircle fraction={0.75} />,
    color: "text-emerald-400",
  },
  overdue: {
    icon: <AlertCircle className="size-4" />,
    color: "text-red-400",
  },
  today: {
    icon: <Sun className="size-4" />,
    color: "text-primary-400",
  },
  week: {
    icon: <CalendarDays className="size-4" />,
    color: "text-sky-400",
  },
  later: {
    icon: <CalendarClock className="size-4" />,
    color: "text-indigo-300",
  },
  someday: {
    icon: <DashedCircle />,
    color: "text-muted",
  },
  claude: {
    icon: <ClaudeIcon className="size-3.5" />,
    color: "text-soft",
  },
};
