"""Sending through iCloud. Blocking; run it in a thread.

The steps are taken one by one, because what a broken connection means depends on where it broke: before the text was
handed over nothing has been sent, and after that nobody can tell.
"""

import smtplib
import ssl
from collections.abc import Sequence

from api.mail.provider import MailAuthError, MailProviderError, MailRefusedError, MailUnsureError

HOST, PORT = "smtp.mail.me.com", 587
TIMEOUT_SECONDS = 30
# For all of a mail with files, on a slow line.
SENDING_TIMEOUT_SECONDS = 300


def _said(answer: bytes) -> str:
  return answer.decode("utf-8", "replace").replace("\r\n", " ").replace("\n", " ").strip()[:200]


def _refusal(code: int, answer: bytes, what: str) -> MailProviderError:
  """4xx is for now, 5xx is for good."""
  return MailProviderError(f"iCloud Mail asked to wait: {_said(answer)}") if 400 <= code < 500 else MailRefusedError(f"{what}: {_said(answer)}")


def send(username: str, password: str, sender: str, recipients: Sequence[str], raw: bytes) -> None:
  """To everyone or to no one: with an address that is refused, nothing is sent."""
  server: smtplib.SMTP | None = None
  try:
    server = smtplib.SMTP(HOST, PORT, timeout=TIMEOUT_SECONDS)
    server.starttls(context=ssl.create_default_context())
    server.login(username, password)
    code, answer = server.mail(sender)
    if code != 250:
      raise _refusal(code, answer, f"iCloud won't send from {sender}")
    for recipient in recipients:
      code, answer = server.rcpt(recipient)
      if code not in (250, 251):
        raise _refusal(code, answer, f"iCloud won't deliver to {recipient}")
    if server.sock is not None:
      server.sock.settimeout(SENDING_TIMEOUT_SECONDS)
    try:
      code, answer = server.data(raw)
    except smtplib.SMTPDataError as error:
      raise _refusal(error.smtp_code, error.smtp_error if isinstance(error.smtp_error, bytes) else error.smtp_error.encode(), "iCloud refused") from error
    except (smtplib.SMTPException, OSError) as error:
      raise MailUnsureError("The connection to iCloud broke while it was being sent") from error
    if code != 250:
      raise _refusal(code, answer, "iCloud refused")
  except smtplib.SMTPAuthenticationError as error:
    raise MailAuthError("iCloud didn't accept the app-specific password") from error
  except (smtplib.SMTPException, OSError) as error:
    raise MailProviderError("iCloud Mail didn't answer") from error
  finally:
    if server is not None:
      server.close()
