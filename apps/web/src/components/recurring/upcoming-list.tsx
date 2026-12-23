import type { TransactionDirection, UpcomingPayment } from "@bessel/client";
import { Badge } from "@/components/ui-kit";
import { Amount } from "@/lib/privacy";
import { cn } from "@/lib/utils";
import { dueLabel } from "./recurring-utils";

export function CompanyBadge() {
  return <Badge tone="accent">Company</Badge>;
}

export function signedAmount(
  direction: TransactionDirection,
  amount: number,
): number {
  return direction === "credit" ? amount : -amount;
}

/** Payments expected soon, soonest first, with late ones on top. */
export function UpcomingList({
  payments,
  today,
}: {
  payments: UpcomingPayment[];
  today: string;
}) {
  return (
    <ul className="flex flex-col gap-1.5">
      {payments.map((p) => (
        <li
          key={`${p.key}-${p.typical_amount}-${p.date.toISOString()}`}
          className="flex items-center justify-between gap-3 text-13"
        >
          <span className="flex min-w-0 items-center gap-2">
            <span
              className={cn(
                "w-20 shrink-0 text-12",
                p.late ? "text-warning" : "text-white/45",
              )}
            >
              {p.late ? "Late" : dueLabel(p.date, today)}
            </span>
            <span className="flex min-w-0 flex-wrap items-center gap-x-2">
              <span className="max-w-full truncate text-white/85">
                {p.name}
              </span>
              {p.is_business && <CompanyBadge />}
            </span>
          </span>
          <Amount
            value={signedAmount(p.direction, p.amount)}
            currency={p.currency}
            sign
            exact
            className={cn(
              "shrink-0 text-13",
              p.direction === "credit" ? "text-income" : "text-white/80",
            )}
          />
        </li>
      ))}
    </ul>
  );
}
