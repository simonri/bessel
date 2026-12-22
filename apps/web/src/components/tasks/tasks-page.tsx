import { Spinner } from "@bessel/ui/components/spinner";
import { lazy, Suspense } from "react";

// The task widget is the whole feature; the page gives it the full area.
const TasksBoard = lazy(() =>
  import("@/routes/_app/tasks").then((m) => ({
    default: m.Route.options.component as React.ComponentType,
  })),
);

export function TasksPage() {
  return (
    <div className="mx-auto -my-3 min-h-0 w-full max-w-6xl flex-1">
      <Suspense
        fallback={
          <div className="flex h-full items-center justify-center">
            <Spinner className="size-5 text-white/50" />
          </div>
        }
      >
        <TasksBoard />
      </Suspense>
    </div>
  );
}
