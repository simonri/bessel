import { useAuth0 } from "@auth0/auth0-react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef } from "react";
import { StatusPage } from "@/components/status-page";
import { PrimaryButton } from "@/components/ui-kit";
import { startLogin } from "@/providers/auth";

export const Route = createFileRoute("/login")({
  component: LoginPage,
});

function LoginPage() {
  const { loginWithRedirect, isAuthenticated, isLoading, error } = useAuth0();
  const navigate = useNavigate();

  useEffect(() => {
    if (!isLoading && isAuthenticated) {
      navigate({ to: "/" });
    }
  }, [isLoading, isAuthenticated, navigate]);

  // In Electron, loginWithRedirect() opens the system browser and this window
  // stays mounted, so an effect re-run would start a second OAuth transaction
  // and invalidate the state of the one the user is completing. Fire once.
  const loginStarted = useRef(false);

  useEffect(() => {
    if (!isLoading && !isAuthenticated && !error && !loginStarted.current) {
      loginStarted.current = true;
      void startLogin(loginWithRedirect);
    }
  }, [isLoading, isAuthenticated, error, loginWithRedirect]);

  if (error) {
    return (
      <StatusPage
        title="Couldn't sign in"
        actions={
          <PrimaryButton onClick={() => void startLogin(loginWithRedirect)}>
            Try again
          </PrimaryButton>
        }
      >
        {error.message}
      </StatusPage>
    );
  }

  return <StatusPage pending title="Signing in…" />;
}
