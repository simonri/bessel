import type { MemoryEventCategory } from "@bessel/client";
import {
  Baby,
  Briefcase,
  Circle,
  Flag,
  GraduationCap,
  Heart,
  HeartPulse,
  House,
  Plane,
  Signpost,
  Users,
} from "lucide-react";
import { CATEGORIES } from "./life-events";

const ICONS = {
  birth: Baby,
  move: House,
  work: Briefcase,
  education: GraduationCap,
  relationship: Heart,
  family: Users,
  health: HeartPulse,
  travel: Plane,
  milestone: Flag,
  decision: Signpost,
  other: Circle,
} satisfies Record<MemoryEventCategory, unknown>;

export function CategoryIcon({ category }: { category: MemoryEventCategory }) {
  const Icon = ICONS[category];
  const label = CATEGORIES.find(({ value }) => value === category)?.label;
  return (
    <span title={category === "other" ? undefined : label} className="shrink-0">
      <Icon
        aria-hidden
        className={
          category === "other"
            ? "mx-1 size-1.5 fill-current text-white/20"
            : "size-3.5 text-white/40"
        }
      />
    </span>
  );
}
