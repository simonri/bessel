import { Spinner } from "@bessel/ui/components/spinner";
import type { ReactNode } from "react";

/** A whole window with one thing to say: signing in, connecting, failing. */
export function StatusPage({
  pending,
  title,
  actions,
  children,
}: {
  pending?: boolean;
  title: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="flex min-h-svh items-center justify-center bg-background p-6">
      <div
        role={pending ? "status" : undefined}
        className="flex w-full max-w-md flex-col items-center gap-3 text-center"
      >
        {pending && <Spinner className="size-5 text-soft" />}
        <h1
          className={
            pending ? "text-13 text-muted" : "type-heading text-strong"
          }
        >
          {title}
        </h1>
        {children && (
          <div className="w-full text-13 leading-relaxed text-muted">
            {children}
          </div>
        )}
        {actions && <div className="mt-1 flex gap-2">{actions}</div>}
      </div>
    </div>
  );
}
