import type { SubscriptionEvent } from "@bessel/client";
import { Badge } from "@/components/ui-kit";
import { Amount } from "@/lib/privacy";
import { actBy, dayText } from "./subscription-utils";

/** What will change and when: "Goes up from 381 kr to about 459 kr on 1 Aug 2027". */
export function EventText({
  event,
  currency,
  today,
}: {
  event: SubscriptionEvent;
  currency: string;
  today: string;
}) {
  const day = dayText(event.date, today);
  const amount = event.amount !== null && (
    <>
      {event.approximate && "about "}
      <Amount value={event.amount} currency={currency} exact />
    </>
  );
  switch (event.kind) {
    case "trial_ends":
      return (
        <>
          Free until {day}, then {amount}
        </>
      );
    case "price_change":
      return (
        <>
          Goes {(event.amount ?? 0) > (event.old_amount ?? 0) ? "up" : "down"}{" "}
          from{" "}
          <Amount value={event.old_amount ?? 0} currency={currency} exact /> to{" "}
          {amount} on {day}
        </>
      );
    case "binding_ends":
      return <>Bound until {day}</>;
    case "renews":
      return (
        <>
          Renews on {day} for {amount}
        </>
      );
    case "ends":
      return <>Cancelled, runs until {day}</>;
  }
}

/** The last day to do something about it. */
export function ActBy({
  event,
  today,
}: {
  event: SubscriptionEvent;
  today: string;
}) {
  const when = actBy(event, today);
  if (when === "none" || !event.act_by) return null;
  if (when === "missed") return <Badge>Too late to cancel before then</Badge>;
  return (
    <Badge tone={when === "soon" ? "warning" : "neutral"}>
      Cancel by {dayText(event.act_by, today)}
    </Badge>
  );
}
