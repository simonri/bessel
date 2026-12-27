import type {
  RecurringSeriesSchema,
  SubscriptionSchema,
  SubscriptionTotal,
} from "@bessel/client";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@bessel/ui/components/collapsible";
import { Skeleton } from "@bessel/ui/components/skeleton";
import { Plus, Repeat } from "lucide-react";
import { useState } from "react";
import {
  Badge,
  Card,
  Disc,
  EmptyState,
  FoldArrow,
  PageHeader,
  Panel,
  PanelRow,
  PrimaryButton,
  placeholderKeys,
  QuietButton,
  SectionLabel,
  Segmented,
} from "@/components/ui-kit";
import { useLocalDay } from "@/lib/local-day";
import { Amount, HideAmountsButton } from "@/lib/privacy";
import { OtherPayments } from "../recurring/other-payments";
import { CADENCE_LABELS } from "../recurring/recurring-utils";
import { CompanyBadge, UpcomingList } from "../recurring/upcoming-list";
import { UPCOMING_DAYS, useRecurring } from "../recurring/use-recurring";
import { ActBy, EventText } from "./event-line";
import { SubscriptionDialog } from "./subscription-dialog";
import {
  SubscriptionFormDialog,
  type SubscriptionStart,
} from "./subscription-form";
import {
  type Ahead,
  aheadOf,
  dayText,
  nextPayments,
  type SortBy,
  sorted,
  summaryOf,
} from "./subscription-utils";
import { useSubscriptions } from "./use-subscriptions";

const SHOWN_AHEAD = 4;
const SORTS: { value: SortBy; label: string }[] = [
  { value: "cost", label: "Cost" },
  { value: "change", label: "Next change" },
  { value: "name", label: "Name" },
];

/** What it all costs, your own money and the company's apart, a line per currency. */
function Costs({ totals }: { totals: SubscriptionTotal[] }) {
  return (
    <Panel>
      {totals.map((total) => (
        <div
          key={`${total.currency}-${total.is_business}`}
          className="flex flex-wrap items-baseline gap-x-6 gap-y-1 px-4 py-3"
        >
          <span className="w-20 text-13 text-soft">
            {total.is_business ? "Company" : "You"}
          </span>
          <span className="text-12 text-muted">
            <Amount
              value={total.per_month}
              currency={total.currency}
              className="text-15 font-medium text-strong"
            />{" "}
            a month
          </span>
          <span className="text-12 text-muted">
            <Amount
              value={total.per_year}
              currency={total.currency}
              className="text-15 font-medium text-strong"
            />{" "}
            a year
          </span>
        </div>
      ))}
    </Panel>
  );
}

function WhatHappens({
  ahead,
  today,
  onOpen,
}: {
  ahead: Ahead[];
  today: string;
  onOpen: (item: SubscriptionSchema) => void;
}) {
  const [all, setAll] = useState(false);
  if (ahead.length === 0) return null;
  const shown = all ? ahead : ahead.slice(0, SHOWN_AHEAD);
  return (
    <section>
      <SectionLabel>What happens next</SectionLabel>
      <Panel>
        {shown.map(({ subscription, event }) => (
          <PanelRow
            key={`${subscription.id}-${event.kind}-${+event.date}`}
            onClick={() => onOpen(subscription)}
          >
            <span className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="truncate text-13 font-medium text-strong">
                {subscription.name}
              </span>
              <span className="text-12 text-soft">
                <EventText
                  event={event}
                  currency={subscription.currency}
                  today={today}
                />
              </span>
            </span>
            <ActBy event={event} today={today} />
          </PanelRow>
        ))}
      </Panel>
      {ahead.length > SHOWN_AHEAD && (
        <QuietButton className="mt-2" onClick={() => setAll(!all)}>
          {all ? "Show fewer" : `Show all ${ahead.length}`}
        </QuietButton>
      )}
    </section>
  );
}

function SubscriptionRow({
  item,
  today,
  onOpen,
}: {
  item: SubscriptionSchema;
  today: string;
  onOpen: () => void;
}) {
  const when = item.next_charge && `next ${dayText(item.next_charge, today)}`;
  return (
    <PanelRow onClick={onOpen}>
      <Disc aria-hidden className="bg-white/[0.06] text-soft">
        {item.name.slice(0, 1).toUpperCase()}
      </Disc>
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <span className="max-w-full truncate text-13 font-medium text-strong">
            {item.name}
          </span>
          {item.is_business && <CompanyBadge />}
          {item.issues.length > 0 && <Badge tone="warning">Odd payment</Badge>}
          {item.unsure && <Badge>Is this right?</Badge>}
        </span>
        <span className="text-12 text-muted">
          {[CADENCE_LABELS[item.cadence], when].filter(Boolean).join(" - ")}
        </span>
      </span>
      <span className="shrink-0 text-right">
        {item.state === "trial" ? (
          <span className="text-13 font-medium text-normal">Free</span>
        ) : (
          <Amount
            value={item.amount}
            currency={item.currency}
            exact
            className="block text-13 font-medium text-normal"
          />
        )}
        {item.cadence !== "monthly" && item.amount > 0 && (
          <span className="type-caption text-muted">
            <Amount value={item.per_month} currency={item.currency} /> a month
          </span>
        )}
      </span>
    </PanelRow>
  );
}

const startFrom = (series: RecurringSeriesSchema): SubscriptionStart => ({
  name: series.name,
  is_business: series.is_business,
  currency: series.currency,
  cadence: series.cadence,
  prices: [{ from_date: series.first_date, amount: series.typical_amount }],
  match: [series.detected_name],
});

/** Everything paid for again and again: its terms, what changes and when to act, then what else repeats. */
export function SubscriptionsPage() {
  const today = useLocalDay();
  const { data, isLoading } = useSubscriptions();
  const { data: recurring } = useRecurring();
  const [sort, setSort] = useState<SortBy>("cost");
  const [openId, setOpenId] = useState<string | null>(null);
  const [form, setForm] = useState<{
    item?: SubscriptionSchema;
    start?: SubscriptionStart;
  } | null>(null);
  const items = data?.subscriptions ?? [];
  const running = sorted(
    items.filter((item) => item.state !== "ended"),
    sort,
    today,
  );
  const ended = items.filter((item) => item.state === "ended");
  const open = items.find((item) => item.id === openId);
  const upcoming = nextPayments(items, recurring, today, UPCOMING_DAYS);
  const rows = (list: SubscriptionSchema[]) => (
    <Panel>
      {list.map((item) => (
        <SubscriptionRow
          key={item.id}
          item={item}
          today={today}
          onOpen={() => setOpenId(item.id)}
        />
      ))}
    </Panel>
  );
  return (
    <div className="@container mx-auto flex w-full max-w-6xl flex-col gap-6">
      <PageHeader
        title="Subscriptions"
        summary={data ? summaryOf(items) : null}
      >
        <HideAmountsButton />
        <PrimaryButton size="sm" onClick={() => setForm({})}>
          <Plus />
          Add
        </PrimaryButton>
      </PageHeader>
      {isLoading && (
        <div className="flex flex-col gap-2">
          {placeholderKeys(4).map((key) => (
            <Skeleton key={key} className="h-12 w-full rounded-xl" />
          ))}
        </div>
      )}
      {data && items.length === 0 && (
        <EmptyState icon={<Repeat />} title="No subscriptions yet">
          Claude adds the ones it finds in your mail and payments, with what
          they cost, when that changes and when to cancel.
        </EmptyState>
      )}
      {data && data.totals.length > 0 && <Costs totals={data.totals} />}
      <WhatHappens
        ahead={aheadOf(running, today)}
        today={today}
        onOpen={(item) => setOpenId(item.id)}
      />
      {running.length > 0 && (
        <section>
          <SectionLabel
            action={
              <Segmented
                label="Sort by"
                value={sort}
                onChange={setSort}
                options={SORTS}
                size="xs"
              />
            }
          >
            All
          </SectionLabel>
          {rows(running)}
        </section>
      )}
      {ended.length > 0 && (
        <Collapsible>
          <CollapsibleTrigger className="group flex items-center gap-1 text-13 text-muted hover:text-normal">
            <FoldArrow className="text-current" />
            Ended ({ended.length})
          </CollapsibleTrigger>
          <CollapsibleContent className="pt-3">
            {rows(ended)}
          </CollapsibleContent>
        </Collapsible>
      )}
      {upcoming.length > 0 && (
        <section>
          <SectionLabel>Next {UPCOMING_DAYS} days</SectionLabel>
          <Card label={`Next ${UPCOMING_DAYS} days`}>
            <UpcomingList payments={upcoming} today={today} />
          </Card>
        </section>
      )}
      {recurring && (
        <OtherPayments
          series={recurring.series.filter((s) => !s.subscription_id)}
          today={today}
          onKeep={(series) => setForm({ start: startFrom(series) })}
        />
      )}
      {open && !form && (
        <SubscriptionDialog
          item={open}
          today={today}
          onEdit={() => setForm({ item: open })}
          onClose={() => setOpenId(null)}
        />
      )}
      {form && (
        <SubscriptionFormDialog {...form} onClose={() => setForm(null)} />
      )}
    </div>
  );
}
