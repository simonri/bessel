import { ROW_PICKED, ROW_STYLE } from "@bessel/ui/lib/control-style";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** The bar on top of each column. They share a height, so the line under them runs across the page. */
export const MAIL_BAR =
  "flex min-h-14 shrink-0 items-center border-b border-white/[0.07]";

/**
 * A line in the list. Every one has the same height and the same columns: who,
 * what, when. On a phone who and when share the first line.
 */
export function MailRow({
  id,
  title,
  picked,
  strong,
  who,
  subject,
  rest,
  marks,
  when,
  actions,
  onOpen,
}: {
  /** The conversation it opens. */
  id?: string;
  title?: string;
  /** Open beside the list. */
  picked?: boolean;
  /** What is unread stands out by weight alone. */
  strong?: boolean;
  who: ReactNode;
  subject: string;
  rest?: string | null;
  marks?: ReactNode;
  when?: string;
  /** In place of the time under the pointer. */
  actions?: ReactNode;
  onOpen: () => void;
}) {
  return (
    <li className="group relative border-b border-white/[0.07]">
      <button
        type="button"
        data-thread={id}
        title={title}
        aria-current={picked || undefined}
        onClick={onOpen}
        className={cn(
          ROW_STYLE,
          "grid h-14 grid-cols-[minmax(0,1fr)_auto] content-center gap-x-4 gap-y-0.5 rounded-none px-4 py-0 @3xl:h-10 @3xl:grid-cols-[11rem_minmax(0,1fr)_auto]",
          picked && ROW_PICKED,
          strong ? "font-semibold text-strong" : "text-soft",
        )}
      >
        <span className="flex min-w-0 items-baseline gap-1.5">{who}</span>
        <span className="col-span-2 row-start-2 truncate @3xl:col-span-1 @3xl:row-start-auto">
          {subject}
          {rest && <span className="font-normal text-muted"> - {rest}</span>}
        </span>
        <span className="col-start-2 row-start-1 flex items-center justify-end gap-2 text-12 @3xl:col-start-auto @3xl:row-start-auto [&_svg]:size-3.5 [&_svg]:text-muted">
          {marks}
          <span
            className={cn(
              "text-right tabular-nums @3xl:w-19",
              !strong && "text-muted",
              actions && "pointer-fine:group-hover:invisible",
            )}
          >
            {when}
          </span>
        </span>
      </button>
      {/* For the mouse. The keyboard has E and #, and the open mail has the same two buttons. */}
      {actions && (
        <span
          aria-hidden
          className="absolute top-1 right-3 hidden items-center gap-1 pointer-fine:group-hover:flex @3xl:top-1.5"
        >
          {actions}
        </span>
      )}
    </li>
  );
}
