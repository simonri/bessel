import {
  getAccountsOverviewOptions,
  getTransactionSummaryOptions,
} from "@bessel/client";
import { useQuery } from "@tanstack/react-query";
import { format } from "date-fns";
import type { ReactNode } from "react";
import {
  isLive,
  STATUS_LABEL,
  toAgentStatus,
  useClaudeSessions,
} from "@/components/claude-sessions/claude-sessions-store";
import { useShowCanvas } from "@/components/claude-sessions/show-canvas-context";
import { StatusDot } from "@/components/claude-sessions/status-dot";
import { useOpenClaudeSession } from "@/components/claude-sessions/use-open-claude-session";
import { client } from "@/lib/client";
import { isDesktop } from "@/lib/environment";
import { Amount, HideAmountsButton } from "@/lib/privacy";
import { Block } from "./block";

const SESSIONS_SHOWN = 5;

/** Claude sessions that are running, those waiting for an answer first; a click opens one on the canvas. */
function Sessions() {
  const { sessions } = useClaudeSessions();
  const open = useOpenClaudeSession(useShowCanvas());
  const live = sessions
    .filter((s) => isLive(s.status))
    .sort(
      (a, b) =>
        Number(b.status === "waiting") - Number(a.status === "waiting") ||
        b.createdAt - a.createdAt,
    );
  if (live.length === 0) return null;
  return (
    <Block title="Canvas" page="canvas">
      <ul className="-mx-2 flex flex-col">
        {live.slice(0, SESSIONS_SHOWN).map((session) => (
          <li key={session.key}>
            <button
              type="button"
              onClick={() => open(session)}
              className="flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left transition-colors duration-150 hover:bg-white/[0.05]"
            >
              <StatusDot status={toAgentStatus(session.status)} />
              <span className="min-w-0 flex-1 truncate text-13 text-white/85">
                {session.name}
              </span>
              <span className="shrink-0 text-12 text-white/45">
                {STATUS_LABEL[session.status]}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </Block>
  );
}

export function SessionsBlock() {
  return isDesktop ? <Sessions /> : null;
}

function Figure({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="text-12 text-white/50">{label}</dt>
      <dd className="text-13 font-medium text-white/85">{children}</dd>
    </div>
  );
}

/** What there is to pay with, how the month compares, and accounts that stopped updating. */
export function MoneyBlock({ now }: { now: Date }) {
  const { data: overview } = useQuery(getAccountsOverviewOptions({ client }));
  const { data: month } = useQuery(
    getTransactionSummaryOptions({
      client,
      query: { year: now.getFullYear(), month: now.getMonth() + 1 },
    }),
  );
  if (!overview?.accounts.length) return null;

  const own = overview.totals.find((t) => t.owner === "personal");
  const currency = own?.currency ?? overview.totals[0]?.currency;
  const net = overview.totals
    .filter((t) => t.currency === currency)
    .reduce((sum, t) => sum + t.net, 0);
  const flow = month?.currencies.find((c) => c.currency === currency);
  const stale = overview.accounts.filter((a) => a.source.issue);
  return (
    <Block
      title="Money"
      page="accounts"
      action={
        <span className="-mr-1.5 flex">
          <HideAmountsButton />
        </span>
      }
    >
      <dl className="flex flex-col gap-1.5">
        {own && (
          <Figure label="Your cash">
            <Amount
              value={own.cash}
              currency={own.currency}
              className="text-15 text-white/90"
            />
          </Figure>
        )}
        {flow && (
          <Figure label={`Spent in ${format(now, "MMMM")}`}>
            <Amount value={flow.spending} currency={flow.currency} />
            {!!flow.average_spending && (
              <span className="ml-1.5 font-normal text-white/45">
                of usual{" "}
                <Amount
                  value={flow.average_spending}
                  currency={flow.currency}
                />
              </span>
            )}
          </Figure>
        )}
        {currency && (
          <Figure label="Net worth">
            <Amount value={net} currency={currency} />
          </Figure>
        )}
      </dl>
      {stale.length > 0 && (
        <ul
          aria-label="Not up to date"
          className="mt-3 flex flex-col gap-1.5 border-t border-white/[0.06] pt-3"
        >
          {stale.map((account) => (
            <li key={account.id} className="text-12">
              <span className="text-white/80">{account.name}</span>
              <span className="block text-warning/85">
                {account.source.problem}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Block>
  );
}
