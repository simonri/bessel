import type {
  SubscriptionChange,
  SubscriptionIssue,
  SubscriptionSchema,
} from "@bessel/client";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@bessel/ui/components/dialog";
import { format } from "date-fns";
import { type ReactNode, useState } from "react";
import {
  Field,
  Notice,
  PrimaryButton,
  QuietButton,
  SoftButton,
  TextInput,
} from "@/components/ui-kit";
import { apiDate, fromApiDate } from "@/lib/local-day";
import { Amount } from "@/lib/privacy";
import { CADENCE_LABELS } from "../recurring/recurring-utils";
import { ActBy, EventText } from "./event-line";
import { dayText, noticeText } from "./subscription-utils";
import { useChangeSubscription } from "./use-subscriptions";

function Fact({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <dt className="text-12 text-muted">{name}</dt>
      <dd className="text-13 text-normal wrap-anywhere">{children}</dd>
    </div>
  );
}

function IssueNotice({
  item,
  issue,
  today,
}: {
  item: SubscriptionSchema;
  issue: SubscriptionIssue;
  today: string;
}) {
  const { update, pending } = useChangeSubscription();
  const paid = <Amount value={issue.paid} currency={item.currency} exact />;
  const checked = { payments_checked_on: issue.date };
  const differs = issue.kind === "price_differs";
  const newPrice = () =>
    update(
      item,
      {
        ...checked,
        prices: [
          ...item.prices.filter((step) => +step.from_date !== +issue.date),
          { from_date: issue.date, amount: issue.paid },
        ],
      },
      "The new price is saved",
    );
  return (
    <Notice
      tone="warning"
      title={differs ? "Not the price you agreed on" : "Charged after it ended"}
      actions={
        <>
          {differs && (
            <SoftButton disabled={pending} onClick={newPrice}>
              It's the new price
            </SoftButton>
          )}
          <SoftButton
            disabled={pending}
            onClick={() => update(item, checked, "Noted, nothing changed")}
          >
            It's fine
          </SoftButton>
        </>
      }
    >
      <p>
        {paid} on {dayText(issue.date, today)}
        {issue.expected !== null && (
          <>
            , expected{" "}
            <Amount value={issue.expected} currency={item.currency} exact />
          </>
        )}
      </p>
    </Notice>
  );
}

const FIELD_NAMES: Record<string, string> = {
  binding_until: "bound until",
  cancel_url: "page to cancel on",
  charged_on: "day it's charged",
  ends_on: "last day",
  is_business: "who pays",
  match: "words in its payments",
  notice_count: "notice",
  notice_unit: "notice",
  payments_checked_on: "checked payments",
  prices: "price",
  unsure: "what to check",
};

function changeText(change: SubscriptionChange): string {
  const who = change.by === "user" ? "You" : "Claude";
  if (change.fields.length === 0) return `${who} added it`;
  const fields = new Set(
    change.fields.map(
      (field) => FIELD_NAMES[field] ?? field.replace(/_/g, " "),
    ),
  );
  return `${who} changed ${[...fields].join(", ")}`;
}

function CancelledForm({
  item,
  today,
  onDone,
}: {
  item: SubscriptionSchema;
  today: string;
  onDone: () => void;
}) {
  const [last, setLast] = useState(today);
  const { update, pending } = useChangeSubscription();
  return (
    <div className="flex flex-wrap items-end gap-2">
      <Field label="The last day it runs">
        {(id) => (
          <TextInput
            id={id}
            type="date"
            value={last}
            onChange={(e) => setLast(e.target.value)}
          />
        )}
      </Field>
      <PrimaryButton
        disabled={!last || pending}
        onClick={() => {
          update(
            item,
            { ends_on: apiDate(last) },
            "Saved. You're told if it's charged after that",
          );
          onDone();
        }}
      >
        Save
      </PrimaryButton>
      <QuietButton size="default" onClick={onDone}>
        Cancel
      </QuietButton>
    </div>
  );
}

/** One subscription: its price rules, how to leave it, what it has cost and what was changed. */
export function SubscriptionDialog({
  item,
  today,
  onEdit,
  onClose,
}: {
  item: SubscriptionSchema;
  today: string;
  onEdit: () => void;
  onClose: () => void;
}) {
  const { update, undo, remove, pending } = useChangeSubscription();
  const [cancelling, setCancelling] = useState(false);
  const money = (value: number) => (
    <Amount value={value} currency={item.currency} exact />
  );
  const notice = noticeText(item);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="flex max-h-[85dvh] max-w-2xl flex-col">
        <DialogHeader>
          <DialogTitle className="wrap-anywhere">{item.name}</DialogTitle>
          <DialogDescription>
            {item.approximate && "About "}
            {money(item.amount)} - {CADENCE_LABELS[item.cadence].toLowerCase()}
            {" - "}
            {money(item.per_year)} a year
            {item.is_business && " - the company pays"}
          </DialogDescription>
        </DialogHeader>
        <div className="-mx-1 flex min-h-0 flex-col gap-4 overflow-y-auto overscroll-contain px-1">
          {item.issues.map((issue) => (
            <IssueNotice
              key={issue.kind}
              item={item}
              issue={issue}
              today={today}
            />
          ))}
          {item.unsure && (
            <Notice
              title="Is this right?"
              actions={
                <>
                  <SoftButton
                    disabled={pending}
                    onClick={() =>
                      update(item, { unsure: null }, "Thanks, that's settled")
                    }
                  >
                    That's right
                  </SoftButton>
                  <SoftButton onClick={onEdit}>Change it</SoftButton>
                </>
              }
            >
              <p className="wrap-anywhere">{item.unsure}</p>
            </Notice>
          )}
          {item.events.length > 0 && (
            <ul aria-label="What happens next" className="flex flex-col gap-2">
              {item.events.map((event) => (
                <li
                  key={`${event.kind}-${+event.date}`}
                  className="flex flex-wrap items-center gap-2 text-13 text-strong"
                >
                  <span>
                    <EventText
                      event={event}
                      currency={item.currency}
                      today={today}
                    />
                  </span>
                  <ActBy event={event} today={today} />
                </li>
              ))}
            </ul>
          )}
          <dl className="grid gap-4 sm:grid-cols-2">
            <Fact name="Price">
              <ul>
                {item.prices.map((step) => (
                  <li key={+step.from_date}>
                    {step.amount === 0 ? "Free" : money(step.amount)} from{" "}
                    {dayText(step.from_date, today)}
                    {step.approximate && ", not promised"}
                  </li>
                ))}
              </ul>
            </Fact>
            <Fact name="To leave">
              {notice ? `${notice} notice` : "No notice known"}
              {item.binding_until && (
                <>, bound until {dayText(item.binding_until, today)}</>
              )}
            </Fact>
            {item.next_charge && item.next_amount !== null && (
              <Fact name="Next payment">
                {money(item.next_amount)} on {dayText(item.next_charge, today)}
              </Fact>
            )}
            {item.payment_method && (
              <Fact name="Paid with">{item.payment_method}</Fact>
            )}
            <Fact name="Paid so far">
              {item.paid_since ? (
                <>
                  {money(item.paid_total)} since{" "}
                  {dayText(item.paid_since, today)}, the latest{" "}
                  {dayText(item.payments[0].date, today)}
                </>
              ) : (
                "No payment seen yet"
              )}
            </Fact>
            {(item.how_to_cancel || item.cancel_url) && (
              <Fact name="How to cancel">
                {item.how_to_cancel && (
                  <p className="whitespace-pre-line">{item.how_to_cancel}</p>
                )}
                {item.cancel_url && (
                  <a
                    href={item.cancel_url}
                    target="_blank"
                    rel="noreferrer"
                    className="underline underline-offset-2 hover:text-strong"
                  >
                    Open the page
                  </a>
                )}
              </Fact>
            )}
            {item.terms && (
              <Fact name="Other terms">
                <p className="whitespace-pre-line">{item.terms}</p>
              </Fact>
            )}
            {item.sources.length > 0 && (
              <Fact name="Where it's from">
                <ul>
                  {item.sources.map((source) => (
                    <li key={`${source.label} ${source.url}`}>
                      {source.url ? (
                        <a
                          href={source.url}
                          target="_blank"
                          rel="noreferrer"
                          className="underline underline-offset-2 hover:text-strong"
                        >
                          {source.label}
                        </a>
                      ) : (
                        source.label
                      )}
                    </li>
                  ))}
                </ul>
              </Fact>
            )}
          </dl>
          {item.changes.length > 0 && (
            <section className="flex flex-col gap-2">
              <h3 className="text-12 text-muted">What was changed</h3>
              <ul className="flex flex-col gap-2 text-12 text-soft">
                {item.changes.map((change, i) => (
                  <li
                    key={+change.at}
                    className="flex flex-wrap items-center justify-between gap-2"
                  >
                    <span className="min-w-0 wrap-anywhere">
                      {format(change.at, "d MMM")}: {changeText(change)}
                      {change.why && ` - ${change.why}`}
                    </span>
                    {i === 0 && change.fields.length > 0 && (
                      <QuietButton
                        disabled={pending}
                        onClick={() => undo(item)}
                      >
                        Undo
                      </QuietButton>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
        {cancelling ? (
          <CancelledForm
            item={item}
            today={format(
              fromApiDate(item.next_charge ?? apiDate(today)),
              "yyyy-MM-dd",
            )}
            onDone={() => setCancelling(false)}
          />
        ) : (
          <div className="flex flex-wrap gap-2">
            <SoftButton onClick={onEdit}>Change</SoftButton>
            {!item.ends_on && (
              <SoftButton onClick={() => setCancelling(true)}>
                I've cancelled it
              </SoftButton>
            )}
            <SoftButton
              destructive
              disabled={pending}
              onClick={() => {
                onClose();
                remove(item);
              }}
            >
              Take off the list
            </SoftButton>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
