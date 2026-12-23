import {
  type DatePrecision,
  type EventBrief,
  type MemoryEventCategory,
  type MemorySensitivity,
  saveMemoryEventMutation,
} from "@bessel/client";
import { Checkbox } from "@bessel/ui/components/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@bessel/ui/components/dialog";
import { Textarea } from "@bessel/ui/components/textarea";
import { useMutation } from "@tanstack/react-query";
import { format } from "date-fns";
import { type FormEvent, useState } from "react";
import {
  Field,
  Notice,
  OptionSelect,
  PrimaryButton,
  QuietButton,
  TextInput,
} from "@/components/ui-kit";
import { errorDetail } from "@/lib/api-error";
import { client } from "@/lib/client";
import { apiDate, fromApiDate, useLocalDay } from "@/lib/local-day";
import { CATEGORIES, PRECISIONS } from "./life-events";

const SENSITIVITIES: { value: MemorySensitivity; label: string }[] = [
  { value: "normal", label: "Anywhere it helps" },
  { value: "health", label: "Only for health" },
  { value: "money", label: "Only for money" },
  { value: "relationships", label: "Only for relationships" },
  { value: "private", label: "Only when I bring it up" },
];
const isoDay = (day: Date) => format(fromApiDate(day), "yyyy-MM-dd");

function EventForm({
  event,
  about,
  onClose,
  onSaved,
}: {
  event: EventBrief | null;
  about: string | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const today = useLocalDay();
  const [title, setTitle] = useState(event?.title ?? "");
  const [from, setFrom] = useState(event ? isoDay(event.happened_on) : today);
  const [to, setTo] = useState(event?.ended_on ? isoDay(event.ended_on) : "");
  const [detail, setDetail] = useState(event?.detail ?? "");
  const [people, setPeople] = useState(event?.people.join(", ") ?? "");
  const [sensitivity, setSensitivity] = useState<MemorySensitivity>(
    // What others told about themselves isn't for every answer.
    event?.sensitivity ?? (about ? "relationships" : "normal"),
  );
  const [category, setCategory] = useState<MemoryEventCategory>(
    event?.category ?? "other",
  );
  const [precision, setPrecision] = useState<DatePrecision>(
    event?.precision ?? "day",
  );
  const [approximate, setApproximate] = useState(event?.approximate ?? false);
  const [reviewOn, setReviewOn] = useState(
    event?.review_on ? isoDay(event.review_on) : "",
  );
  const [outcome, setOutcome] = useState(event?.outcome ?? "");
  const save = useMutation({
    ...saveMemoryEventMutation({ client }),
    onSuccess: () => {
      onSaved();
      onClose();
    },
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate({
      body: {
        event_id: event?.id,
        kind: event?.kind ?? "event",
        about,
        category,
        precision,
        approximate,
        title: title.trim(),
        happened_on: apiDate(from),
        ended_on: to ? apiDate(to) : null,
        detail: detail.trim() || null,
        people: people
          .split(",")
          .map((name) => name.trim())
          .filter(Boolean),
        importance: event?.importance ?? 3,
        sensitivity,
        review_on: reviewOn ? apiDate(reviewOn) : null,
        outcome: outcome.trim() || null,
        evidence: [{ source: "user" }],
      },
    });
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <Field label="What happened">
        {(id) => (
          <TextInput
            id={id}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={300}
            autoFocus
          />
        )}
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Day">
          {(id) => (
            <TextInput
              id={id}
              type="date"
              value={from}
              onChange={(e) => setFrom(e.target.value)}
            />
          )}
        </Field>
        <Field label="Last day, if longer">
          {(id) => (
            <TextInput
              id={id}
              type="date"
              min={from}
              value={to}
              onChange={(e) => setTo(e.target.value)}
            />
          )}
        </Field>
      </div>
      {(event?.kind ?? "event") === "event" && (
        <div className="grid grid-cols-2 gap-3">
          <Field label="What you know of the date">
            <OptionSelect
              aria-label="What you know of the date"
              value={precision}
              onChange={setPrecision}
              options={PRECISIONS}
            />
          </Field>
          <Field label="Kind">
            <OptionSelect
              aria-label="Kind"
              value={category}
              onChange={setCategory}
              options={CATEGORIES}
            />
          </Field>
          <label className="col-span-2 flex items-center gap-2 text-12 text-white/65">
            <Checkbox
              checked={approximate}
              onCheckedChange={(checked) => setApproximate(checked === true)}
            />
            Around then, not exactly
          </label>
        </div>
      )}
      <Field label="Details">
        {(id) => (
          <Textarea
            id={id}
            rows={3}
            maxLength={4000}
            value={detail}
            onChange={(e) => setDetail(e.target.value)}
          />
        )}
      </Field>
      {category === "decision" && (
        <>
          <Field label="Look back at it on">
            {(id) => (
              <TextInput
                id={id}
                type="date"
                value={reviewOn}
                onChange={(e) => setReviewOn(e.target.value)}
              />
            )}
          </Field>
          <Field label="How it turned out">
            {(id) => (
              <Textarea
                id={id}
                rows={2}
                maxLength={2000}
                value={outcome}
                onChange={(e) => setOutcome(e.target.value)}
              />
            )}
          </Field>
        </>
      )}
      {!about && (
        <Field label="With, separated by commas">
          {(id) => (
            <TextInput
              id={id}
              value={people}
              onChange={(e) => setPeople(e.target.value)}
            />
          )}
        </Field>
      )}
      <Field label="Claude may bring it up">
        <OptionSelect
          aria-label="When Claude may bring it up"
          value={sensitivity}
          onChange={setSensitivity}
          options={SENSITIVITIES}
        />
      </Field>
      {save.isError && (
        <Notice tone="danger">
          {errorDetail(save.error, "Couldn't save it")}
        </Notice>
      )}
      <div className="flex justify-end gap-2">
        <QuietButton size="default" onClick={onClose}>
          Cancel
        </QuietButton>
        <PrimaryButton
          type="submit"
          disabled={!title.trim() || !from || save.isPending}
        >
          Save
        </PrimaryButton>
      </div>
    </form>
  );
}

/** Adds to the user's timeline, or to the life of `about`, or corrects `event`. */
export function EventDialog({
  open,
  event,
  about = null,
  onClose,
  onSaved,
}: {
  open: boolean;
  event: EventBrief | null;
  /** Whose life it is part of, when not the user's own. */
  about?: string | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>
            {event
              ? "Edit event"
              : about
                ? `Add to ${about}'s life`
                : "Add to your timeline"}
          </DialogTitle>
          <DialogDescription>
            {about
              ? "Something that happened to them, such as a move or a new job."
              : "Claude reads it to keep up with your life."}
          </DialogDescription>
        </DialogHeader>
        <EventForm
          key={event?.id ?? "new"}
          event={event}
          about={about}
          onClose={onClose}
          onSaved={onSaved}
        />
      </DialogContent>
    </Dialog>
  );
}
