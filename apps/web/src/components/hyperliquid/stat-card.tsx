import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Card } from "@/components/ui-kit";
import { pastel } from "./coin-badge";

export function StatCard({
  icon: Icon,
  hue,
  label,
  value,
  detail,
}: {
  icon: LucideIcon;
  hue: number;
  label: string;
  value: ReactNode;
  detail?: ReactNode;
}) {
  return (
    <Card className="flex min-w-0 flex-col gap-2">
      <div className="flex items-center gap-2">
        <span
          className="flex size-6 shrink-0 items-center justify-center rounded-full"
          style={{ backgroundColor: pastel(hue, 0.16), color: pastel(hue) }}
        >
          <Icon className="size-3.5" />
        </span>
        <span className="truncate text-11 font-medium text-white/50">
          {label}
        </span>
      </div>
      <div className="min-w-0">
        <p className="truncate type-metric text-white/90">{value}</p>
        <p className="truncate text-11 text-white/40">{detail ?? " "}</p>
      </div>
    </Card>
  );
}
