import { Suspense } from "react";
import preview from "#.storybook/preview";
import { PAGE_LOADING, pageIsReady } from "#.storybook/ready";
import { type ApiState, wholeApi } from "#.storybook/schema-api";
import { WindowManager } from "@/components/canvas/window-manager";
import { PAGE_REGISTRY, type PageKey } from "@/components/pages";
import { SettingsDialogProvider } from "@/components/settings-dialog";

/** Every page, with the whole API full, empty, silent and broken. */
function Page({ page }: { page: PageKey; api: ApiState }) {
  const { component: Component, noPadding } = PAGE_REGISTRY[page];
  if (!Component) return null;
  return (
    <WindowManager>
      <SettingsDialogProvider>
        <main className={noPadding ? "h-screen" : "p-4 md:p-6"}>
          <Suspense fallback={<p>{PAGE_LOADING}</p>}>
            <Component />
          </Suspense>
        </main>
      </SettingsDialogProvider>
    </WindowManager>
  );
}

const meta = preview.meta({
  title: "Pages/All",
  component: Page,
  parameters: { flush: true },
  args: { page: "today", api: "filled" },
  beforeEach({ msw, args }) {
    msw.use(...wholeApi(args.api));
  },
  play: pageIsReady,
});

export const TodayFilled = meta.story({
  args: { page: "today", api: "filled" },
});
export const TodayEmpty = meta.story({ args: { page: "today", api: "empty" } });
export const TodayLoading = meta.story({
  args: { page: "today", api: "loading" },
});
export const TodayFailing = meta.story({
  args: { page: "today", api: "failing" },
});
export const TravelFilled = meta.story({
  args: { page: "travel", api: "filled" },
});
export const TravelEmpty = meta.story({
  args: { page: "travel", api: "empty" },
});
export const TravelLoading = meta.story({
  args: { page: "travel", api: "loading" },
});
export const TravelFailing = meta.story({
  args: { page: "travel", api: "failing" },
});
export const TimelineFilled = meta.story({
  args: { page: "timeline", api: "filled" },
});
export const TimelineEmpty = meta.story({
  args: { page: "timeline", api: "empty" },
});
export const TimelineLoading = meta.story({
  args: { page: "timeline", api: "loading" },
});
export const TimelineFailing = meta.story({
  args: { page: "timeline", api: "failing" },
});
export const GoogleTimelineFilled = meta.story({
  args: { page: "googleTimeline", api: "filled" },
});
export const GoogleTimelineEmpty = meta.story({
  args: { page: "googleTimeline", api: "empty" },
});
export const GoogleTimelineLoading = meta.story({
  args: { page: "googleTimeline", api: "loading" },
});
export const GoogleTimelineFailing = meta.story({
  args: { page: "googleTimeline", api: "failing" },
});
export const HyperliquidFilled = meta.story({
  args: { page: "hyperliquid", api: "filled" },
});
export const HyperliquidEmpty = meta.story({
  args: { page: "hyperliquid", api: "empty" },
});
export const HyperliquidLoading = meta.story({
  args: { page: "hyperliquid", api: "loading" },
});
export const HyperliquidFailing = meta.story({
  args: { page: "hyperliquid", api: "failing" },
});
export const CalendarFilled = meta.story({
  args: { page: "calendar", api: "filled" },
});
export const CalendarEmpty = meta.story({
  args: { page: "calendar", api: "empty" },
});
export const CalendarLoading = meta.story({
  args: { page: "calendar", api: "loading" },
});
export const CalendarFailing = meta.story({
  args: { page: "calendar", api: "failing" },
});
export const TimeFilled = meta.story({ args: { page: "time", api: "filled" } });
export const TimeEmpty = meta.story({ args: { page: "time", api: "empty" } });
export const TimeLoading = meta.story({
  args: { page: "time", api: "loading" },
});
export const TimeFailing = meta.story({
  args: { page: "time", api: "failing" },
});
export const ClimateFilled = meta.story({
  args: { page: "climate", api: "filled" },
});
export const TasksFilled = meta.story({
  args: { page: "tasks", api: "filled" },
});
export const TasksEmpty = meta.story({ args: { page: "tasks", api: "empty" } });
export const TasksLoading = meta.story({
  args: { page: "tasks", api: "loading" },
});
export const TasksFailing = meta.story({
  args: { page: "tasks", api: "failing" },
});
export const ActivityFilled = meta.story({
  args: { page: "activity", api: "filled" },
});
export const ActivityEmpty = meta.story({
  args: { page: "activity", api: "empty" },
});
export const ActivityLoading = meta.story({
  args: { page: "activity", api: "loading" },
});
export const ActivityFailing = meta.story({
  args: { page: "activity", api: "failing" },
});
export const SleepFilled = meta.story({
  args: { page: "sleep", api: "filled" },
});
export const SleepEmpty = meta.story({ args: { page: "sleep", api: "empty" } });
export const SleepLoading = meta.story({
  args: { page: "sleep", api: "loading" },
});
export const SleepFailing = meta.story({
  args: { page: "sleep", api: "failing" },
});
export const LifeFilled = meta.story({ args: { page: "life", api: "filled" } });
export const LifeEmpty = meta.story({ args: { page: "life", api: "empty" } });
export const LifeLoading = meta.story({
  args: { page: "life", api: "loading" },
});
export const LifeFailing = meta.story({
  args: { page: "life", api: "failing" },
});
export const InsightsFilled = meta.story({
  args: { page: "insights", api: "filled" },
});
export const InsightsEmpty = meta.story({
  args: { page: "insights", api: "empty" },
});
export const InsightsLoading = meta.story({
  args: { page: "insights", api: "loading" },
});
export const InsightsFailing = meta.story({
  args: { page: "insights", api: "failing" },
});
export const RecipesFilled = meta.story({
  args: { page: "recipes", api: "filled" },
});
export const RecipesEmpty = meta.story({
  args: { page: "recipes", api: "empty" },
});
export const RecipesLoading = meta.story({
  args: { page: "recipes", api: "loading" },
});
export const RecipesFailing = meta.story({
  args: { page: "recipes", api: "failing" },
});
export const MailFilled = meta.story({
  args: { page: "mail", api: "filled" },
});
export const MailEmpty = meta.story({
  args: { page: "mail", api: "empty" },
});
export const MailLoading = meta.story({
  args: { page: "mail", api: "loading" },
});
export const MailFailing = meta.story({
  args: { page: "mail", api: "failing" },
});
export const ContactsFilled = meta.story({
  args: { page: "contacts", api: "filled" },
});
export const ContactsEmpty = meta.story({
  args: { page: "contacts", api: "empty" },
});
export const ContactsLoading = meta.story({
  args: { page: "contacts", api: "loading" },
});
export const ContactsFailing = meta.story({
  args: { page: "contacts", api: "failing" },
});
export const TransactionsFilled = meta.story({
  args: { page: "transactions", api: "filled" },
});
export const TransactionsEmpty = meta.story({
  args: { page: "transactions", api: "empty" },
});
export const TransactionsLoading = meta.story({
  args: { page: "transactions", api: "loading" },
});
export const TransactionsFailing = meta.story({
  args: { page: "transactions", api: "failing" },
});
export const RecurringFilled = meta.story({
  args: { page: "recurring", api: "filled" },
});
export const RecurringEmpty = meta.story({
  args: { page: "recurring", api: "empty" },
});
export const RecurringLoading = meta.story({
  args: { page: "recurring", api: "loading" },
});
export const RecurringFailing = meta.story({
  args: { page: "recurring", api: "failing" },
});
export const AccountsFilled = meta.story({
  args: { page: "accounts", api: "filled" },
});
export const AccountsEmpty = meta.story({
  args: { page: "accounts", api: "empty" },
});
export const AccountsLoading = meta.story({
  args: { page: "accounts", api: "loading" },
});
export const AccountsFailing = meta.story({
  args: { page: "accounts", api: "failing" },
});
export const InvestmentsFilled = meta.story({
  args: { page: "investments", api: "filled" },
});
export const InvestmentsEmpty = meta.story({
  args: { page: "investments", api: "empty" },
});
export const InvestmentsLoading = meta.story({
  args: { page: "investments", api: "loading" },
});
export const InvestmentsFailing = meta.story({
  args: { page: "investments", api: "failing" },
});
