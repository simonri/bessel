"""Finds out who runs the mail for an address, so nobody has to know what a server is called."""

from dataclasses import dataclass

import dns.asyncresolver
import dns.exception

from api.models.mail import MailProvider

_GOOGLE_DOMAINS = {"gmail.com", "googlemail.com"}
_APPLE_DOMAINS = {"icloud.com", "me.com", "mac.com"}
# Whose servers a domain's mail goes to, and what to call them.
_SERVERS: tuple[tuple[str, MailProvider | None, str], ...] = (
  ("google.com", MailProvider.google, "Google"),
  ("googlemail.com", MailProvider.google, "Google"),
  ("icloud.com", MailProvider.icloud, "iCloud"),
  ("outlook.com", None, "Outlook"),
  ("protonmail.ch", None, "Proton Mail"),
  ("messagingengine.com", None, "Fastmail"),
  ("yahoodns.net", None, "Yahoo"),
  ("one.com", None, "one.com"),
  ("loopia.se", None, "Loopia"),
)
LOOKUP_SECONDS = 5


@dataclass(frozen=True)
class Detected:
  provider: MailProvider | None
  # Who it is, also when Bessel can't connect to them yet.
  name: str | None
  # The address is on a domain of the user's own, so iCloud needs the Apple address to sign in with.
  own_domain: bool = False


async def mail_servers(domain: str) -> list[str]:
  """The domain's mail servers, the preferred one first. Only the domain is asked about, never the address."""
  try:
    answer = await dns.asyncresolver.resolve(domain, "MX", lifetime=LOOKUP_SECONDS)
  except (dns.exception.DNSException, OSError):
    return []
  return [str(record.exchange).rstrip(".").lower() for record in sorted(answer, key=lambda r: r.preference)]


async def detect(email: str) -> Detected:
  domain = email.rpartition("@")[2].strip().lower()
  if domain in _GOOGLE_DOMAINS:
    return Detected(MailProvider.google, "Google")
  if domain in _APPLE_DOMAINS:
    return Detected(MailProvider.icloud, "iCloud")
  for server in await mail_servers(domain):
    for suffix, provider, name in _SERVERS:
      if server == suffix or server.endswith(f".{suffix}"):
        return Detected(provider, name, own_domain=True)
  return Detected(None, None, own_domain=True)
