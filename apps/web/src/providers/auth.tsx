import {
  type AppState,
  Auth0Provider,
  type GetTokenSilentlyOptions,
  type LogoutOptions,
  type RedirectLoginOptions,
  useAuth0,
} from "@auth0/auth0-react";
import { useNavigate } from "@tanstack/react-router";
import { type ReactNode, useEffect } from "react";
import { isSessionEndedError, setAccessTokenRefresher } from "@/lib/auth-token";
import { client } from "@/lib/client";
import { forgetKeptQueries } from "@/lib/kept-queries";
import { tailnetOrigin } from "@/lib/tailnet";
import { killAllTerminalSessions } from "@/lib/terminal-sessions";
import { clearUserStorage, shouldForceLoginPrompt } from "@/lib/user-storage";

function AuthInterceptor() {
  const { isAuthenticated, getAccessTokenSilently, logout } = useAuth0();

  useEffect(() => {
    if (!isAuthenticated) return;

    const getToken = async (options?: GetTokenSilentlyOptions) => {
      try {
        return await getAccessTokenSilently(options);
      } catch (error) {
        if (isSessionEndedError(error)) {
          logout({ logoutParams: { returnTo: window.location.origin } });
        }
        throw error;
      }
    };

    const id = client.interceptors.request.use(async (request) => {
      request.headers.set("Authorization", `Bearer ${await getToken()}`);
      return request;
    });
    setAccessTokenRefresher(() => getToken({ cacheMode: "off" }));

    return () => {
      client.interceptors.request.eject(id);
      setAccessTokenRefresher(null);
    };
  }, [isAuthenticated, getAccessTokenSilently, logout]);

  return null;
}

// In Electron, loginWithRedirect() opens the Auth0/Google login in the OS's
// real default browser instead of navigating this window (see startLogin
// below) — Google blocks its own login page when it detects an embedded
// browser like an Electron BrowserWindow, regardless of User-Agent spoofing.
// The system browser hands the OAuth callback to apps/desktop's local
// loopback server (main.ts's startAuthLogin), which forwards the callback URL
// here over IPC so it can be fed into the SDK exactly like a normal window
// navigation would.
function ElectronAuthCallback() {
  const { handleRedirectCallback } = useAuth0();
  const navigate = useNavigate();

  useEffect(() => {
    if (!isElectron) return;
    return window.electron!.auth.onCallback((url) => {
      handleRedirectCallback(url)
        .then((result) => {
          const returnTo = (result?.appState as AppState | undefined)?.returnTo;
          navigate({ to: returnTo ?? "/" });
        })
        .catch((err: unknown) => {
          console.error("Failed to complete Google/Auth0 login", err);
        });
    });
  }, [handleRedirectCallback, navigate]);

  return null;
}

// Custom Auth0 cache backed by Electron's safeStorage (OS keychain encryption).
// Only used when running inside the Electron shell — the main process encrypts
// the token blob via safeStorage and stores it in userData, never touching
// the renderer's localStorage.
class ElectronAuthCache {
  async get<T>(key: string): Promise<T | undefined> {
    const value = await window.electron!.auth.get(key);
    if (value === null) return undefined;
    try {
      return JSON.parse(value) as T;
    } catch {
      // A corrupt entry is a cache miss; the SDK re-authenticates.
      return undefined;
    }
  }

  async set<T>(key: string, entry: T): Promise<void> {
    await window.electron!.auth.set(key, JSON.stringify(entry));
  }

  async remove(key: string): Promise<void> {
    await window.electron!.auth.remove(key);
  }

  async allKeys(): Promise<string[]> {
    return window.electron!.auth.allKeys();
  }
}

const isElectron = typeof window !== "undefined" && !!window.electron;

// Third-party redirects that also carry code+state; they're not Auth0
// callbacks and must be left for their own routes to handle.
const NON_AUTH0_CALLBACK_PATHS = new Set([
  "/oauth/google-calendar",
  "/bank-connections/callback",
  "/montrose/callback",
]);

export function isNonAuth0Callback(pathname: string): boolean {
  return NON_AUTH0_CALLBACK_PATHS.has(pathname);
}

// One-time purge: remove any plaintext Auth0 tokens left in localStorage from
// before this change. Keys follow the pattern @@auth0spajs@@::...
if (isElectron) {
  for (let i = localStorage.length - 1; i >= 0; i--) {
    const key = localStorage.key(i);
    if (key?.startsWith("@@auth0spajs@@")) {
      localStorage.removeItem(key);
    }
  }
}

const electronCache = isElectron ? new ElectronAuthCache() : undefined;

const domain = import.meta.env.VITE_AUTH0_DOMAIN as string;
const clientId = import.meta.env.VITE_AUTH0_CLIENT_ID as string;
const audience = import.meta.env.VITE_AUTH0_AUDIENCE as string;

const redirectUri = isElectron
  ? undefined
  : (tailnetOrigin() ?? (import.meta.env.VITE_FRONTEND_URL as string));

// Electron has no fixed redirect_uri: apps/desktop/src/main.ts opens the
// OAuth loopback callback server on an OS-assigned port per login attempt
// (see main.ts's startAuthLogin, reached here via the "auth:start-login" IPC
// call below) rather than a fixed one, so two running instances never fight
// over the same port. The Auth0 application's Allowed Callback URLs include
// the wildcard pattern "http://127.0.0.1:*/callback" to match whatever port
// comes back.
//
// Call this instead of loginWithRedirect() directly wherever the app logs in.
export async function startLogin(
  loginWithRedirect: (options?: RedirectLoginOptions) => Promise<void>,
): Promise<void> {
  // After an explicit logout, show the login screen instead of letting the
  // identity provider's still-live session silently sign the same user in.
  const prompt = shouldForceLoginPrompt() ? { prompt: "login" as const } : {};
  if (!isElectron) {
    await loginWithRedirect({ authorizationParams: prompt });
    return;
  }
  const port = await window.electron!.auth.startLogin();
  await loginWithRedirect({
    openUrl: (url: string) => void window.electron!.shell.openExternal(url),
    authorizationParams: {
      ...prompt,
      redirect_uri: `http://127.0.0.1:${port}/callback`,
    },
  });
}

/**
 * Explicit, user-initiated logout: ends this device's terminals and wipes the
 * user's local data before handing off to Auth0. Not for involuntary
 * sign-outs (an expired session), which should keep the user's canvas.
 */
export function logOut(logout: (options?: LogoutOptions) => Promise<void>) {
  killAllTerminalSessions();
  const forgotten = forgetKeptQueries();
  clearUserStorage();
  void forgotten.then(() =>
    logout({ logoutParams: { returnTo: window.location.origin } }),
  );
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const navigate = useNavigate();

  return (
    <Auth0Provider
      domain={domain}
      clientId={clientId}
      cacheLocation={isElectron ? undefined : "localstorage"}
      cache={isElectron ? electronCache : undefined}
      useRefreshTokens={true}
      useRefreshTokensFallback={!isElectron}
      skipRedirectCallback={
        typeof window !== "undefined" &&
        isNonAuth0Callback(window.location.pathname)
      }
      onRedirectCallback={(appState?: AppState) => {
        navigate({ href: (appState?.returnTo as string) ?? "/" });
      }}
      authorizationParams={{
        redirect_uri: redirectUri,
        audience,
        scope: "openid profile email offline_access",
      }}
    >
      <AuthInterceptor />
      <ElectronAuthCallback />
      {children}
    </Auth0Provider>
  );
}
