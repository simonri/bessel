import type { DayPeriod } from "@bessel/client";
import { startOfDay, subDays } from "date-fns";
import { HttpResponse, http } from "msw";
import preview from "#.storybook/preview";
import { client } from "@/lib/client";
import { EveryMinute } from "./every-minute";

const MINUTE = 60;

/** Made-up days: late nights, a few calls, a run now and then, and a week away from the computer. */
function madeUpDays(): DayPeriod[] {
  const today = startOfDay(new Date());
  return Array.from({ length: 70 }, (_, i) => 69 - i).flatMap((back) => {
    const midnight = subDays(today, back).getTime() / 1000;
    const shift = ((back * 37) % 90) - 45;
    const span = (
      kind: DayPeriod["kind"],
      from: number,
      to: number,
    ): DayPeriod => ({
      kind,
      start_ts: midnight + (from + shift) * MINUTE,
      end_ts: midnight + (to + shift) * MINUTE,
    });
    const isAway = back > 30 && back < 38;
    const work = Array.from({ length: 9 }, (_, n) => 600 + n * 75).map(
      (from, n) =>
        span("computer", from, from + 40 + ((back * (n + 3) * 7) % 34)),
    );
    return [
      ...(back > 12 ? [span("sleep", 60, 520)] : []),
      ...(isAway ? [] : work),
      ...(back % 4 === 0 ? [span("call", 1285, 1310 + (back % 40))] : []),
      ...(back % 6 === 0 ? [span("workout", 1325 + (back % 40), 1380)] : []),
    ];
  });
}

const meta = preview.meta({
  title: "Insights/Every minute",
  component: EveryMinute,
  beforeEach({ msw }) {
    msw.use(
      http.get(`${client.getConfig().baseUrl}/v1/days/periods`, () =>
        HttpResponse.json({ periods: madeUpDays() }),
      ),
    );
  },
});

export const TenWeeks = meta.story({
  play: async ({ canvas }) => {
    await canvas.findByRole("img", { name: /^70 days/ });
  },
});

export const SpotPressed = meta.story({
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole("img", { name: /^70 days/ }));
    await canvas.findByRole("button", { name: "Open day" });
  },
});
