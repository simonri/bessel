import { useAuth0 } from "@auth0/auth0-react";
import { completeMontrose, type MontroseStatusResponse } from "@bessel/client";
import { Button } from "@bessel/ui/components/button";
import { Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { StatusPage } from "@/components/status-page";
import { client } from "@/lib/client";

/** Set when Montrose was just connected, so the accounts page offers to choose its accounts. */
export const MONTROSE_CONNECTED_KEY = "bessel:montrose-connected";

/**
 * Whether the user is just back from connecting Montrose with accounts still
 * to bring in. The mark is used up either way, so it's offered once.
 */
export function takeMontroseToChoose(status: MontroseStatusResponse): boolean {
  let connected = false;
  try {
    connected = sessionStorage.getItem(MONTROSE_CONNECTED_KEY) !== null;
    sessionStorage.removeItem(MONTROSE_CONNECTED_KEY);
  } catch {}
  return (
    connected &&
    (status.connection?.accounts.some((a) => !a.bank_account_id) ?? false)
  );
}

const DENIED_MESSAGE = "Access wasn't approved. Start again from Bessel.";
const FALLBACK_MESSAGE =
  "Montrose couldn't complete the approval. Start again from Bessel.";

// Montrose's BankID login sends the user back here, not to the API, so the
// code is exchanged with the signed-in user's token and the API can check
// the login was started by them.
export function MontroseCallbackPage() {
  const { isLoading, isAuthenticated, loginWithRedirect } = useAuth0();
  const navigate = useNavigate();
  const [params] = useState(() => new URLSearchParams(window.location.search));
  const [failure, setFailure] = useState<string | null>(null);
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
    if (params.has("error") || !code || !state) {
      setFailure(DENIED_MESSAGE);
      return;
    }

    completeMontrose({
      client,
      body: { code, state, iss: params.get("iss") },
      throwOnError: true,
    })
      .then(() => {
        try {
          sessionStorage.setItem(MONTROSE_CONNECTED_KEY, "1");
        } catch {}
        void navigate({ to: "/accounts" });
      })
      .catch((error: unknown) => {
        const detail = (error as { detail?: unknown } | null)?.detail;
        setFailure(typeof detail === "string" ? detail : FALLBACK_MESSAGE);
      });
  }, [isLoading, isAuthenticated, loginWithRedirect, navigate, params]);

  if (failure === null)
    return <StatusPage pending title="Connecting Montrose…" />;
  return (
    <StatusPage
      title="Montrose not connected"
      actions={
        <Button asChild>
          <Link to="/accounts">Open accounts</Link>
        </Button>
      }
    >
      {failure}
    </StatusPage>
  );
}
