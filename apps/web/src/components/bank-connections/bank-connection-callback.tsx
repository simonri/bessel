import { useAuth0 } from "@auth0/auth0-react";
import { completeBankConnection } from "@bessel/client";
import { Button } from "@bessel/ui/components/button";
import { Link } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { StatusPage } from "@/components/status-page";
import { client } from "@/lib/client";

type Outcome =
  | { status: "pending" }
  | { status: "connected"; bank: string; linked: boolean }
  | { status: "failed"; message: string };

const DENIED_MESSAGE = "Access wasn't approved. Start again from Bessel.";
const FALLBACK_MESSAGE =
  "The bank couldn't complete the approval. Start again from Bessel.";

// The bank's approval page sends the user back here, not to the API, so the
// code is exchanged with the signed-in user's token and the API can check the
// approval was started by them.
export function BankConnectionCallbackPage() {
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
    if (params.has("error") || !code || !state) {
      setOutcome({ status: "failed", message: DENIED_MESSAGE });
      return;
    }

    completeBankConnection({
      client,
      body: { code, state },
      throwOnError: true,
    })
      .then(({ data }) =>
        setOutcome({
          status: "connected",
          bank: data.bank_name,
          linked: data.accounts.some((a) => a.bank_account_id),
        }),
      )
      .catch((error: unknown) => {
        const detail = (error as { detail?: unknown } | null)?.detail;
        setOutcome({
          status: "failed",
          message: typeof detail === "string" ? detail : FALLBACK_MESSAGE,
        });
      });
  }, [isLoading, isAuthenticated, loginWithRedirect, params]);

  if (outcome.status === "pending")
    return <StatusPage pending title="Connecting your bank…" />;
  return (
    <StatusPage
      title={
        outcome.status === "connected"
          ? `${outcome.bank} connected`
          : "Bank not connected"
      }
      actions={
        <Button asChild>
          <Link to="/accounts">Open accounts</Link>
        </Button>
      }
    >
      {outcome.status === "failed"
        ? outcome.message
        : outcome.linked
          ? "Transactions keep importing into the same accounts."
          : "Choose which Bessel account each bank account imports into."}
    </StatusPage>
  );
}
