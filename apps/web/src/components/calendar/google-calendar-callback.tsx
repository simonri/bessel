import { useAuth0 } from "@auth0/auth0-react";
import {
  completeGoogleConnect,
  completeMailGoogleConnect,
} from "@bessel/client";
import { Button } from "@bessel/ui/components/button";
import { Link } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { StatusPage } from "@/components/status-page";
import { client } from "@/lib/client";
import {
  appReturnURL,
  type ConnectResult,
  returnToApp,
} from "@/lib/oauth-app-return";

type Outcome =
  | { status: "pending" }
  | { status: "connected"; email: string }
  | { status: "failed"; message: string };

const DENIED_MESSAGE = "Access wasn't granted. Start again from Bessel.";
const FALLBACK_MESSAGE =
  "Google couldn't complete the sign-in. Start again from Bessel.";

/** In front of `state` when it is a mailbox that is being connected (services/api mail/accounts.py). */
const MAIL_STATE = "mail~";

// Google redirects here, not to the API, so the code is exchanged with the
// signed-in user's token and the API can check the flow was started by them.
// When the phone started it, the result (never the code) goes back to the app.
export function GoogleCalendarCallbackPage() {
  const { isLoading, isAuthenticated, loginWithRedirect } = useAuth0();
  const [params] = useState(() => new URLSearchParams(window.location.search));
  const [outcome, setOutcome] = useState<Outcome>({ status: "pending" });
  const started = useRef(false);

  useEffect(() => {
    if (isLoading || started.current) return;
    started.current = true;

    if (!isAuthenticated) {
      void loginWithRedirect({
        appState: {
          returnTo: window.location.pathname + window.location.search,
        },
      });
      return;
    }

    // The code is single-use: keep it out of history so a reload can't replay it.
    window.history.replaceState(null, "", window.location.pathname);

    const code = params.get("code");
    const state = params.get("state");
    const finish = (result: ConnectResult) => {
      setOutcome(result);
      const back = appReturnURL(state, result);
      if (back) returnToApp(back);
    };
    if (params.has("error") || !code || !state) {
      finish({ status: "failed", message: DENIED_MESSAGE });
      return;
    }

    const complete = state.startsWith(MAIL_STATE)
      ? completeMailGoogleConnect
      : completeGoogleConnect;
    complete({
      client,
      body: { code, state },
      throwOnError: true,
    })
      .then(({ data }) => finish({ status: "connected", email: data.email }))
      .catch((error: unknown) => {
        const detail = (error as { detail?: unknown } | null)?.detail;
        finish({
          status: "failed",
          message: typeof detail === "string" ? detail : FALLBACK_MESSAGE,
        });
      });
  }, [isLoading, isAuthenticated, loginWithRedirect, params]);

  if (outcome.status === "pending")
    return <StatusPage pending title="Connecting your Google account…" />;
  return (
    <StatusPage
      title={
        outcome.status === "connected"
          ? "Google account connected"
          : "Google account not connected"
      }
      actions={
        <Button asChild>
          <Link to="/">Open Bessel</Link>
        </Button>
      }
    >
      {outcome.status === "connected"
        ? `${outcome.email} is syncing to Bessel. You can close this tab.`
        : outcome.message}
    </StatusPage>
  );
}
