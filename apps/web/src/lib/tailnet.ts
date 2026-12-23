/** Where this page is when a development server is opened from another device over Tailscale.
 *  There, "localhost" is that device, so the API and the login have to go through this address. */
export function tailnetOrigin(): string | null {
  if (!import.meta.env.DEV || typeof window === "undefined") return null;
  const { hostname, origin } = window.location;
  return hostname.endsWith(".ts.net") ? origin : null;
}
