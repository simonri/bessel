import type { RecurringKind, RecurringSeriesSchema } from "@bessel/client";
import { listBankAccountsOptions } from "@bessel/client";
import { Button } from "@bessel/ui/components/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@bessel/ui/components/collapsible";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@bessel/ui/components/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@bessel/ui/components/dropdown-menu";
import { Input } from "@bessel/ui/components/input";
import { useForm } from "@tanstack/react-form";
import { useQuery } from "@tanstack/react-query";
import { format } from "date-fns";
import { MoreHorizontal } from "lucide-react";
import { type ReactNode, useState } from "react";
import {
  Badge,
  Disc,
  FoldArrow,
  IconButton,
  Panel,
  SectionLabel,
} from "@/components/ui-kit";
import { client } from "@/lib/client";
import { fromApiDate } from "@/lib/local-day";
import { Amount } from "@/lib/privacy";
import { cn } from "@/lib/utils";
import {
  CADENCE_LABELS,
  dueText,
  KIND_LABELS,
  recentPriceChange,
  seriesSections,
} from "./recurring-utils";
import { CompanyBadge, signedAmount } from "./upcoming-list";
import { type Review, useReviewSeries } from "./use-recurring";

function useAccountNames(): Map<string, string> {
  const { data } = useQuery(
    listBankAccountsOptions({ client, query: { limit: 100 } }),
  );
  return new Map((data?.items ?? []).map((a) => [a.id, a.name]));
}

function SeriesIcon({
  name,
  kind,
  logo,
}: {
  name: string;
  kind: RecurringKind;
  logo?: string | null;
}) {
  return (
    <Disc
      aria-hidden
      logo={logo}
      className={cn(
        kind === "income"
          ? "bg-income/15 text-income"
          : "bg-white/[0.06] text-soft",
      )}
    >
      {name.slice(0, 1).toUpperCase()}
    </Disc>
  );
}

function LateBadge() {
  return <Badge tone="warning">Late</Badge>;
}

function RenameDialog({
  series,
  onClose,
  onRename,
}: {
  series: RecurringSeriesSchema | null;
  onClose: () => void;
  onRename: (series: RecurringSeriesSchema, name: string | null) => void;
}) {
  const form = useForm({
    defaultValues: { name: series?.name ?? "" },
    onSubmit: ({ value }) => {
      if (!series) return;
      const name = value.name.trim();
      onRename(series, name && name !== series.detected_name ? name : null);
      onClose();
    },
  });
  return (
    <Dialog open={!!series} onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Rename</DialogTitle>
          <DialogDescription>
            Only here: the transactions keep their own names.
          </DialogDescription>
        </DialogHeader>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void form.handleSubmit();
          }}
          className="space-y-4"
        >
          <form.Field name="name">
            {(field) => (
              <Input
                aria-label="Name"
                autoFocus
                maxLength={120}
                placeholder={series?.detected_name}
                value={field.state.value}
                onChange={(e) => field.handleChange(e.target.value)}
              />
            )}
          </form.Field>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit">Save</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function SeriesMenu({
  series,
  onReview,
  onRename,
  onKeep,
}: {
  series: RecurringSeriesSchema;
  onReview: (review: Review) => void;
  onRename: () => void;
  onKeep: () => void;
}) {
  const dismissed = series.decision === "dismissed";
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton aria-label={`More for ${series.name}`}>
          <MoreHorizontal />
        </IconButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {series.direction === "debit" && !dismissed && (
          <DropdownMenuItem onSelect={onKeep}>
            Keep as a subscription
          </DropdownMenuItem>
        )}
        {series.decision !== "confirmed" && !dismissed && (
          <DropdownMenuItem
            onSelect={() => onReview({ decision: "confirmed" })}
          >
            Confirm it repeats
          </DropdownMenuItem>
        )}
        <DropdownMenuItem onSelect={onRename}>Rename</DropdownMenuItem>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>Kind</DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            <DropdownMenuRadioGroup
              value={series.kind}
              onValueChange={(kind) =>
                onReview({ kind: kind as RecurringKind })
              }
            >
              {(Object.keys(KIND_LABELS) as RecurringKind[]).map((kind) => (
                <DropdownMenuRadioItem key={kind} value={kind}>
                  {KIND_LABELS[kind]}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuSeparator />
        {dismissed ? (
          <DropdownMenuItem onSelect={() => onReview({ decision: null })}>
            Show again
          </DropdownMenuItem>
        ) : (
          <DropdownMenuItem
            onSelect={() => onReview({ decision: "dismissed" })}
          >
            Not recurring
          </DropdownMenuItem>
        )}
        {series.review_id && (
          <DropdownMenuItem onSelect={() => onReview(null)}>
            Undo my changes
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function seriesCaption(
  series: RecurringSeriesSchema,
  account: string | undefined,
  today: string,
): string {
  const when =
    series.status === "ended" || !series.next_date
      ? `last paid ${format(fromApiDate(series.last_date), "d MMM yyyy")}`
      : series.status === "late"
        ? `was due ${format(fromApiDate(series.next_date), "d MMM")}`
        : dueText(series.next_date, today);
  return [CADENCE_LABELS[series.cadence], account, when]
    .filter(Boolean)
    .join(" - ");
}

function SeriesRow({
  series,
  account,
  today,
  onReview,
  onRename,
  onKeep,
}: {
  series: RecurringSeriesSchema;
  account: string | undefined;
  today: string;
  onReview: (review: Review) => void;
  onRename: () => void;
  onKeep: () => void;
}) {
  const change = recentPriceChange(series);
  const credit = series.direction === "credit";
  return (
    <li className="flex items-center gap-3 px-4 py-3">
      <SeriesIcon
        name={series.name}
        kind={series.kind}
        logo={series.logo_url}
      />
      <div className="min-w-0 flex-1">
        <p className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className="max-w-full truncate text-13 font-medium text-strong">
            {series.name}
          </span>
          {series.is_business && <CompanyBadge />}
          {series.status === "late" && <LateBadge />}
          {change && (
            <Badge>
              {change.new_amount > change.old_amount ? "Up" : "Down"} from{" "}
              <Amount
                value={change.old_amount}
                currency={series.currency}
                exact
              />
            </Badge>
          )}
        </p>
        <p className="truncate type-caption text-muted">
          {seriesCaption(series, account, today)}
        </p>
      </div>
      <div className="shrink-0 text-right">
        <Amount
          value={signedAmount(series.direction, series.typical_amount)}
          currency={series.currency}
          sign
          exact
          className={cn(
            "block text-13 font-medium",
            credit ? "text-income" : "text-normal",
          )}
        />
        {(series.variable || series.cadence !== "monthly") && (
          <span className="type-caption text-muted">
            {series.variable ? (
              "Varies"
            ) : (
              <>
                <Amount
                  value={series.monthly_amount}
                  currency={series.currency}
                />{" "}
                a month
              </>
            )}
          </span>
        )}
      </div>
      <SeriesMenu
        series={series}
        onReview={onReview}
        onRename={onRename}
        onKeep={onKeep}
      />
    </li>
  );
}

function SeriesList({
  title,
  series,
  accounts,
  today,
  onReview,
  onRename,
  onKeep,
}: {
  title: ReactNode;
  series: RecurringSeriesSchema[];
  accounts: Map<string, string>;
  today: string;
  onReview: (series: RecurringSeriesSchema, review: Review) => void;
  onRename: (series: RecurringSeriesSchema) => void;
  onKeep: (series: RecurringSeriesSchema) => void;
}) {
  if (series.length === 0) return null;
  return (
    <section>
      <SectionLabel>{title}</SectionLabel>
      <Panel>
        <ul className="divide-y divide-white/[0.07]">
          {series.map((s) => (
            <SeriesRow
              key={`${s.key}-${s.typical_amount}`}
              series={s}
              account={accounts.get(s.bank_account_id)}
              today={today}
              onReview={(review) => onReview(s, review)}
              onRename={() => onRename(s)}
              onKeep={() => onKeep(s)}
            />
          ))}
        </ul>
      </Panel>
    </section>
  );
}

function Folded({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Collapsible>
      <CollapsibleTrigger className="group flex items-center gap-1 text-13 text-muted hover:text-normal">
        <FoldArrow className="text-current" />
        {title}
      </CollapsibleTrigger>
      <CollapsibleContent className="pt-3">{children}</CollapsibleContent>
    </Collapsible>
  );
}

/** What repeats among the transactions without being kept as a subscription. */
export function OtherPayments({
  series,
  today,
  onKeep,
}: {
  series: RecurringSeriesSchema[];
  today: string;
  onKeep: (series: RecurringSeriesSchema) => void;
}) {
  const accounts = useAccountNames();
  const review = useReviewSeries();
  const [renaming, setRenaming] = useState<RecurringSeriesSchema | null>(null);
  const sections = seriesSections(series);
  const lists = {
    accounts,
    today,
    onReview: review,
    onRename: setRenaming,
    onKeep,
  };
  return (
    <>
      <SeriesList
        title="Other payments that repeat"
        series={sections.out}
        {...lists}
      />
      <SeriesList title="Income" series={sections.income} {...lists} />
      {sections.ended.length > 0 && (
        <Folded title={`No longer seen (${sections.ended.length})`}>
          <SeriesList
            title="Stopped coming, or the account is behind"
            series={sections.ended}
            {...lists}
          />
        </Folded>
      )}
      {sections.dismissed.length > 0 && (
        <Folded title={`Not recurring (${sections.dismissed.length})`}>
          <SeriesList
            title="You said these don't repeat"
            series={sections.dismissed}
            {...lists}
          />
        </Folded>
      )}
      <RenameDialog
        key={renaming ? `${renaming.key}-${renaming.typical_amount}` : "none"}
        series={renaming}
        onClose={() => setRenaming(null)}
        onRename={(series, name) => review(series, { name })}
      />
    </>
  );
}
