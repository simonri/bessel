import { projectHue } from "@/components/tasks/project-colors";
import { Disc } from "@/components/ui-kit";

/** A coin's initial on a soft circle in a colour picked from its name. */
export function CoinBadge({ coin }: { coin: string }) {
  return (
    <Disc aria-hidden hue={projectHue(coin)} className="font-semibold">
      {coin.slice(0, 1)}
    </Disc>
  );
}
