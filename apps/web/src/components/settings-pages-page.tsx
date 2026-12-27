import { getPageUseOptions, type PageUse } from "@bessel/client";
import { useQuery } from "@tanstack/react-query";
import { format } from "date-fns";
import {
  OPTIONAL_PAGES,
  type OptionalPage,
  PAGE_REGISTRY,
  PRIMARY_PAGES,
} from "@/components/pages";
import {
  SettingsRow,
  SettingsSection,
  SettingsToggleRow,
} from "@/components/settings-ui";
import { usePageVisibility } from "@/components/use-page-visibility";
import { useSettings } from "@/hooks/use-settings";
import { client } from "@/lib/client";
import { fromApiDate } from "@/lib/local-day";

const NEEDS: Record<OptionalPage, string> = {
  hyperliquid: "Needs a Hyperliquid address.",
  investments: "Needs an Avanza or Montrose account.",
  sleep: "Comes from the Bessel iPhone app, which isn't public yet.",
  activity: "Recorded by the Bessel desktop app.",
  canvas: "A board of widgets. Its agents and terminals need the desktop app.",
};

/** What the iPhone app starts its pages' names with when it counts them. */
const IPHONE = "ios-";

const day = (date: Date) => format(fromApiDate(date), "d MMM yyyy");

function PageUseSection() {
  const { isVisible } = usePageVisibility();
  const { data } = useQuery({
    ...getPageUseOptions({ client }),
    staleTime: 0,
  });
  if (!data?.counted_since) return null;
  const since = day(data.counted_since);
  const used = new Map(data.pages.map((use) => [use.page, use]));
  const said = (use: PageUse | undefined) =>
    use ? `Last opened ${day(use.last_day)}` : `Not opened since ${since}`;
  return (
    <SettingsSection
      title="What you open"
      description={`Counted since ${since}, for the last 60 days, so Claude can suggest what to improve or remove. Kept in your account only. Widgets on the canvas aren't counted.`}
    >
      {PRIMARY_PAGES.filter(isVisible)
        .map((page) => ({ page, use: used.get(page) }))
        .sort((a, b) => (b.use?.days ?? 0) - (a.use?.days ?? 0))
        .map(({ page, use }) => (
          <SettingsRow
            key={page}
            label={PAGE_REGISTRY[page].title}
            description={said(use)}
          >
            <span className="text-13 text-soft tabular-nums">
              {use?.days ?? 0} {use?.days === 1 ? "day" : "days"}
            </span>
          </SettingsRow>
        ))}
      {data.pages
        .filter(({ page }) => page.startsWith(IPHONE))
        .map((use) => (
          <SettingsRow
            key={use.page}
            label={`iPhone - ${use.page.slice(IPHONE.length)}`}
            description={said(use)}
          >
            <span className="text-13 text-soft tabular-nums">
              {use.days} {use.days === 1 ? "day" : "days"}
            </span>
          </SettingsRow>
        ))}
    </SettingsSection>
  );
}

export function PagesPage() {
  const { settings, update } = useSettings();
  const { isVisible } = usePageVisibility();

  return (
    <div className="space-y-8">
      <SettingsSection title="Today">
        <SettingsToggleRow
          label="Show what's private"
          description="Private, health, money and relationship events, and private work Claude has prepared, show on Today too, where others may see your screen. Otherwise they're in Life."
          checked={settings.showSensitive}
          onCheckedChange={(showSensitive) => update({ showSensitive })}
        />
      </SettingsSection>
      <SettingsSection
        title="Optional pages"
        description="These show in the sidebar once they have something to show. Turn one on or off here."
      >
        {OPTIONAL_PAGES.map((page) => (
          <SettingsToggleRow
            key={page}
            label={PAGE_REGISTRY[page].title}
            description={NEEDS[page]}
            checked={isVisible(page)}
            onCheckedChange={(on) =>
              update({ pageChoices: { ...settings.pageChoices, [page]: on } })
            }
          />
        ))}
      </SettingsSection>
      <PageUseSection />
    </div>
  );
}
