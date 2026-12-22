import { useOpenPage } from "@/components/open-page-context";
import { useSettings } from "@/hooks/use-settings";
import { CARD } from "./block";
import { memoryOfTheDay } from "./today-summary";
import { useLifeEvents } from "./use-life-events";

/** Now and then, what happened on this day before. */
export function MemoryBlock({ now }: { now: Date }) {
  const openPage = useOpenPage();
  const { settings } = useSettings();
  const memory = memoryOfTheDay(useLifeEvents(), now, settings.showSensitive);
  if (!memory) return null;
  return (
    <section aria-label={memory.when} className={CARD}>
      <button
        type="button"
        onClick={() => openPage("life")}
        className="w-full text-left"
      >
        <p className="text-12 text-primary-300">{memory.when}</p>
        <p className="mt-1 text-15 font-medium text-white/90">
          {memory.event.title}
        </p>
        {memory.event.detail && (
          <p className="mt-1 line-clamp-3 text-13 text-white/55">
            {memory.event.detail}
          </p>
        )}
      </button>
    </section>
  );
}
