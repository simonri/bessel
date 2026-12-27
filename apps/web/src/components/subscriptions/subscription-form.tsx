import {
  createSubscriptionMutation,
  type NoticeUnit,
  type PriceStep,
  type RecurringCadence,
  type SubscriptionSchema,
  updateSubscriptionMutation,
} from "@bessel/client";
import { Checkbox } from "@bessel/ui/components/checkbox";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@bessel/ui/components/collapsible";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@bessel/ui/components/dialog";
import { Textarea } from "@bessel/ui/components/textarea";
import { useMutation } from "@tanstack/react-query";
import { addYears, format, parseISO } from "date-fns";
import { X } from "lucide-react";
import { type FormEvent, useState } from "react";
import {
  Field,
  FoldArrow,
  IconButton,
  Notice,
  OptionSelect,
  PrimaryButton,
  QuietButton,
  SoftButton,
  TextInput,
} from "@/components/ui-kit";
import { errorDetail } from "@/lib/api-error";
import { client } from "@/lib/client";
import { apiDate, fromApiDate, useLocalDay } from "@/lib/local-day";
import { CADENCE_LABELS } from "../recurring/recurring-utils";
import { fromMinor, toMinor } from "./subscription-utils";
import { useRefreshSubscriptions } from "./use-subscriptions";

/** What a new one starts from, such as payments already seen. */
export interface SubscriptionStart {
  name: string;
  is_business: boolean;
  currency: string;
  cadence: RecurringCadence;
  prices: PriceStep[];
  match: string[];
}

interface PriceRow {
  key: number;
  from: string;
  amount: string;
  approximate: boolean;
}

const CADENCES = (Object.keys(CADENCE_LABELS) as RecurringCadence[]).map(
  (value) => ({ value, label: CADENCE_LABELS[value] }),
);
const UNITS: { value: NoticeUnit; label: string }[] = [
  { value: "months", label: "Months" },
  { value: "days", label: "Days" },
];
const isoDay = (day: Date | null | undefined) =>
  day ? format(fromApiDate(day), "yyyy-MM-dd") : "";
const dayOrNull = (day: string) => (day ? apiDate(day) : null);
const wordsOf = (text: string) =>
  text
    .split(",")
    .map((word) => word.trim())
    .filter(Boolean);

function Form({
  item,
  start,
  onClose,
}: {
  item: SubscriptionSchema | null;
  start: SubscriptionStart | null;
  onClose: () => void;
}) {
  const today = useLocalDay();
  const refresh = useRefreshSubscriptions();
  const from = item ?? start;
  const [name, setName] = useState(from?.name ?? "");
  const [company, setCompany] = useState(from?.is_business ?? false);
  const [currency, setCurrency] = useState(from?.currency ?? "SEK");
  const [cadence, setCadence] = useState<RecurringCadence>(
    from?.cadence ?? "monthly",
  );
  const [prices, setPrices] = useState<PriceRow[]>(() =>
    from?.prices.length
      ? from.prices.map((step, key) => ({
          key,
          from: isoDay(step.from_date),
          amount: fromMinor(step.amount),
          approximate: step.approximate ?? false,
        }))
      : [{ key: 0, from: today, amount: "", approximate: false }],
  );
  const [varies, setVaries] = useState(item?.varies ?? false);
  const [charged, setCharged] = useState(isoDay(item?.charged_on));
  const [bound, setBound] = useState(isoDay(item?.binding_until));
  const [ends, setEnds] = useState(isoDay(item?.ends_on));
  const [notice, setNotice] = useState(String(item?.notice_count ?? ""));
  const [unit, setUnit] = useState<NoticeUnit>(item?.notice_unit ?? "months");
  const [method, setMethod] = useState(item?.payment_method ?? "");
  const [cancelling, setCancelling] = useState(item?.how_to_cancel ?? "");
  const [url, setUrl] = useState(item?.cancel_url ?? "");
  const [terms, setTerms] = useState(item?.terms ?? "");
  const [match, setMatch] = useState(from?.match?.join(", ") ?? "");
  const [problem, setProblem] = useState<string | null>(null);
  const saved = {
    onSuccess: () => {
      onClose();
      return refresh();
    },
    onError: (error: unknown) =>
      setProblem(errorDetail(error, "Couldn't save it")),
  };
  const create = useMutation({
    ...createSubscriptionMutation({ client }),
    ...saved,
  });
  const update = useMutation({
    ...updateSubscriptionMutation({ client }),
    ...saved,
  });
  const change = (key: number, fields: Partial<PriceRow>) =>
    setPrices((rows) =>
      rows.map((row) => (row.key === key ? { ...row, ...fields } : row)),
    );
  const addPrice = () =>
    setPrices((rows) => [
      ...rows,
      {
        key: Math.max(-1, ...rows.map((row) => row.key)) + 1,
        from: format(
          addYears(parseISO(rows.at(-1)?.from || today), 1),
          "yyyy-MM-dd",
        ),
        amount: "",
        approximate: false,
      },
    ]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const steps = prices.map((row) => ({
      from_date: row.from ? apiDate(row.from) : null,
      amount: toMinor(row.amount),
      approximate: row.approximate,
    }));
    const count = notice.trim() ? Number(notice) : null;
    if (!name.trim()) return setProblem("Give it a name.");
    if (steps.some((step) => step.amount === null || !step.from_date))
      return setProblem(
        "Write each price as a number, with the day it starts.",
      );
    if (count !== null && !(Number.isInteger(count) && count > 0))
      return setProblem("Write the notice as a whole number.");
    const body = {
      name: name.trim(),
      is_business: company,
      currency: currency.trim(),
      cadence,
      prices: steps as PriceStep[],
      varies,
      charged_on: dayOrNull(charged),
      binding_until: dayOrNull(bound),
      ends_on: dayOrNull(ends),
      notice_count: count,
      notice_unit: count === null ? null : unit,
      payment_method: method.trim() || null,
      how_to_cancel: cancelling.trim() || null,
      cancel_url: url.trim() || null,
      terms: terms.trim() || null,
      match: wordsOf(match),
    };
    setProblem(null);
    if (item) update.mutate({ path: { subscription_id: item.id }, body });
    else create.mutate({ body });
  };

  return (
    <form onSubmit={submit} className="flex min-h-0 flex-col gap-4">
      <div className="-mx-1 flex min-h-0 flex-col gap-4 overflow-y-auto overscroll-contain px-1">
        <Field label="Name">
          {(id) => (
            <TextInput
              id={id}
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={120}
              autoFocus
            />
          )}
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Paid">
            {(id) => (
              <OptionSelect
                id={id}
                value={cadence}
                onChange={setCadence}
                options={CADENCES}
              />
            )}
          </Field>
          <Field label="Currency">
            {(id) => (
              <TextInput
                id={id}
                value={currency}
                onChange={(e) => setCurrency(e.target.value)}
                maxLength={3}
              />
            )}
          </Field>
        </div>
        <Field label="Price, each from its day on. 0 while it's free">
          <div className="flex flex-col gap-2">
            {prices.map((row, i) => (
              <div key={row.key} className="flex items-center gap-2">
                <TextInput
                  aria-label={`Price ${i + 1}`}
                  inputMode="decimal"
                  placeholder="129"
                  value={row.amount}
                  onChange={(e) => change(row.key, { amount: e.target.value })}
                />
                <TextInput
                  aria-label={`Price ${i + 1} from`}
                  type="date"
                  value={row.from}
                  onChange={(e) => change(row.key, { from: e.target.value })}
                />
                {prices.length > 1 && (
                  <IconButton
                    aria-label={`Remove price ${i + 1}`}
                    onClick={() =>
                      setPrices((rows) =>
                        rows.filter((other) => other.key !== row.key),
                      )
                    }
                  >
                    <X />
                  </IconButton>
                )}
              </div>
            ))}
            <SoftButton className="self-start" onClick={addPrice}>
              Add a later price
            </SoftButton>
          </div>
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="A day it's charged">
            {(id) => (
              <TextInput
                id={id}
                type="date"
                value={charged}
                onChange={(e) => setCharged(e.target.value)}
              />
            )}
          </Field>
          <Field label="Bound until">
            {(id) => (
              <TextInput
                id={id}
                type="date"
                value={bound}
                onChange={(e) => setBound(e.target.value)}
              />
            )}
          </Field>
          <Field label="Notice to cancel">
            {(id) => (
              <TextInput
                id={id}
                inputMode="numeric"
                placeholder="None"
                value={notice}
                onChange={(e) => setNotice(e.target.value)}
              />
            )}
          </Field>
          <Field label="Notice in">
            {(id) => (
              <OptionSelect
                id={id}
                value={unit}
                onChange={setUnit}
                options={UNITS}
              />
            )}
          </Field>
        </div>
        <label className="flex items-center gap-2 text-13 text-normal">
          <Checkbox
            checked={company}
            onCheckedChange={(on) => setCompany(on === true)}
          />
          The company pays
        </label>
        <Collapsible>
          <CollapsibleTrigger className="group flex items-center gap-1 text-13 text-muted hover:text-normal">
            <FoldArrow className="text-current" />
            More
          </CollapsibleTrigger>
          <CollapsibleContent className="flex flex-col gap-4 pt-3">
            <div className="grid grid-cols-2 gap-3">
              <Field label="Last day, once cancelled">
                {(id) => (
                  <TextInput
                    id={id}
                    type="date"
                    value={ends}
                    onChange={(e) => setEnds(e.target.value)}
                  />
                )}
              </Field>
              <Field label="How it's paid">
                {(id) => (
                  <TextInput
                    id={id}
                    value={method}
                    onChange={(e) => setMethod(e.target.value)}
                    maxLength={120}
                  />
                )}
              </Field>
            </div>
            <Field label="Words in its payments, with commas between">
              {(id) => (
                <TextInput
                  id={id}
                  value={match}
                  onChange={(e) => setMatch(e.target.value)}
                />
              )}
            </Field>
            <label className="flex items-center gap-2 text-13 text-normal">
              <Checkbox
                checked={varies}
                onCheckedChange={(on) => setVaries(on === true)}
              />
              The amount varies a little, such as with an exchange rate
            </label>
            <Field label="How to cancel">
              {(id) => (
                <Textarea
                  id={id}
                  value={cancelling}
                  onChange={(e) => setCancelling(e.target.value)}
                  maxLength={2000}
                />
              )}
            </Field>
            <Field label="Page to cancel on">
              {(id) => (
                <TextInput
                  id={id}
                  type="url"
                  placeholder="https://"
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  maxLength={2000}
                />
              )}
            </Field>
            <Field label="Other terms">
              {(id) => (
                <Textarea
                  id={id}
                  value={terms}
                  onChange={(e) => setTerms(e.target.value)}
                  maxLength={4000}
                />
              )}
            </Field>
          </CollapsibleContent>
        </Collapsible>
      </div>
      {problem && (
        <Notice tone="danger" role="alert">
          {problem}
        </Notice>
      )}
      <div className="flex justify-end gap-2">
        <QuietButton size="default" onClick={onClose}>
          Cancel
        </QuietButton>
        <PrimaryButton
          type="submit"
          disabled={create.isPending || update.isPending}
        >
          Save
        </PrimaryButton>
      </div>
    </form>
  );
}

/** Adds a subscription, or changes one when given `item`. */
export function SubscriptionFormDialog({
  item = null,
  start = null,
  onClose,
}: {
  item?: SubscriptionSchema | null;
  start?: SubscriptionStart | null;
  onClose: () => void;
}) {
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="flex max-h-[85dvh] flex-col">
        <DialogHeader>
          <DialogTitle>
            {item ? `Change ${item.name}` : "Add a subscription"}
          </DialogTitle>
          <DialogDescription>
            Bessel only keeps the terms. It never signs up, pays or cancels.
          </DialogDescription>
        </DialogHeader>
        <Form item={item} start={start} onClose={onClose} />
      </DialogContent>
    </Dialog>
  );
}
