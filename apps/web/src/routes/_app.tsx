import { useAuth0 } from "@auth0/auth0-react";
import { getMeOptions } from "@bessel/client";
import { Spinner } from "@bessel/ui/components/spinner";
import {
  useIsRestoring,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { PersistQueryClientProvider } from "@tanstack/react-query-persist-client";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { AppShell } from "@/components/app-shell";
import { EventReminders } from "@/components/calendar/event-reminders";
import { WindowManager } from "@/components/canvas/window-manager";
import { useReportTimezone } from "@/hooks/use-report-timezone";
import { SettingsProvider } from "@/hooks/use-settings";
import { WorkspaceTemplatesProvider } from "@/hooks/use-workspace-templates";
import { client } from "@/lib/client";
import { keptQueriesOptions } from "@/lib/kept-queries";
import { activateUserStorage } from "@/lib/user-storage";

export const Route = createFileRoute("/_app")({
  component: AppLayout,
});

function Loading() {
  return (
    <div className="flex h-screen w-screen items-center justify-center bg-background">
      <Spinner className="size-6 text-strong" />
    </div>
  );
}

function AppLayout() {
  const { isLoading, isAuthenticated, user } = useAuth0();
  const navigate = useNavigate();

  useEffect(() => {
    if (!isLoading && !isAuthenticated) {
      navigate({ to: "/login" });
    }
  }, [isLoading, isAuthenticated, navigate]);

  if (isLoading || !isAuthenticated || !user?.sub) return <Loading />;

  // Synchronously, before any provider below reads its persisted state in a
  // useState initializer. Idempotent; keyed so a different user remounts.
  activateUserStorage(user.sub);

  return <SignedIn key={user.sub} />;
}

function SignedIn() {
  const queryClient = useQueryClient();
  const [persistOptions] = useState(keptQueriesOptions);

  return (
    <PersistQueryClientProvider
      client={queryClient}
      persistOptions={persistOptions}
    >
      <UserApp />
    </PersistQueryClientProvider>
  );
}

function UserApp() {
  const isRestoring = useIsRestoring();
  const { data: me, isLoading } = useQuery(getMeOptions({ client }));
  useReportTimezone(me ? (me.timezone ?? null) : undefined);

  if (isRestoring || isLoading) return <Loading />;

  return (
    <SettingsProvider>
      <EventReminders />
      <WindowManager>
        <WorkspaceTemplatesProvider>
          <AppShell />
        </WorkspaceTemplatesProvider>
      </WindowManager>
    </SettingsProvider>
  );
}
