import { ArrowRight } from "lucide-react";
import type { ReactNode } from "react";
import { useOpenPage } from "@/components/open-page-context";
import type { PageKey } from "@/components/pages";

export const CARD = "rounded-2xl bg-white/[0.03] p-4 ring-1 ring-white/[0.06]";

/** A part of Today: its title opens the page it comes from. */
export function Block({
  title,
  page,
  action,
  children,
}: {
  title: string;
  page: PageKey;
  action?: ReactNode;
  children: ReactNode;
}) {
  const openPage = useOpenPage();
  return (
    <section aria-label={title} className={CARD}>
      <div className="mb-2.5 flex min-h-7 items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => openPage(page)}
          className="group -ml-1.5 flex items-center gap-1 rounded-md px-1.5 py-0.5 text-13 font-medium text-white/60 transition-colors duration-150 hover:text-white/90"
        >
          {title}
          <ArrowRight className="size-3 opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-visible:opacity-100" />
        </button>
        {action}
      </div>
      {children}
    </section>
  );
}
