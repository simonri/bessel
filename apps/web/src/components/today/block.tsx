import { ArrowRight } from "lucide-react";
import type { ReactNode } from "react";
import { useOpenPage } from "@/components/open-page-context";
import type { PageKey } from "@/components/pages";
import { Card } from "@/components/ui-kit";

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
    <Card
      label={title}
      title={
        <button
          type="button"
          onClick={() => openPage(page)}
          className="group -mx-1.5 -my-0.5 flex items-center gap-1 rounded-md px-1.5 py-0.5 transition-colors duration-150 hover:text-white/90"
        >
          {title}
          <ArrowRight className="size-3 opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-visible:opacity-100" />
        </button>
      }
      action={action}
    >
      {children}
    </Card>
  );
}
