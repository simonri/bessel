import hashlib
import json
import re
import time
import uuid
from collections import Counter
from collections.abc import Collection, Iterable
from dataclasses import dataclass, field
from datetime import UTC, date, datetime
from typing import Any
from uuid import UUID
from zoneinfo import ZoneInfo

import httpx
import structlog
from api.bank_accounts.repository import BankAccountRepository
from api.common.db.postgres import AsyncSession
from api.exceptions import ServiceUnavailableError, ValidationError
from api.klarna.repository import KlarnaPayLaterRepository
from api.models.klarna import KlarnaPayLater
from api.models.transaction import TransactionDirection
from api.transactions.parsers.base import ParsedTransaction
from api.transactions.repository import TransactionRepository
from api.transactions.service import transaction_service

log = structlog.get_logger()

# Plans paid at purchase: the money already shows in a bank account, on a card or in the
# Klarna balance (synced through Enable Banking), so importing them would count it twice.
PAID_AT_PURCHASE = frozenset({"pay in full", "pay now", "pay by card", "swish", "imported from gmail"})
PAY_LATER_PLANS = re.compile(r"^(pay in \d+ days|pay later|pay over \d+ months|pay in \d+( (instal+ments|parts))?|financing)$", re.IGNORECASE)
_CLOCK = re.compile(r"^\d{1,2}:\d{2}$")
# Klarna stamps purchases in UTC; the app, and the user, see the day in Sweden.
KLARNA_TIMEZONE = ZoneInfo("Europe/Stockholm")

KLARNA_URL = "https://app.klarna.com/se/api/post_purchase_bff/post-purchase/feature/graphql"
# The list Klarna's app shows now: the only one with the merchant's logo on card purchases.
PURCHASES_URL = "https://app.klarna.com/se/api/post_purchase_bff/post-purchase/feature/transactions-list/v2"
PAYMENTS_URL = "https://app.klarna.com/se/api/post_purchase_bff/post-purchase/feature/manage-payments/v1"
# Completed payments of what was bought to pay later: "pay-later" invoices, and "account" statements.
PAID_LATER_KINDS = frozenset({"pay-later", "account"})

GRAPHQL_QUERY = """
query transactionList_allList(
  $filter: TransactionFilter
  $prependFilter: TransactionFilter
  $page: PageArgs!
  $transactionKrns: [ID!]
  $context: Context!
  $lastCreatedAt: String
) {
  transactionsList(
    filter: $filter
    page: $page
    transactionKrns: $transactionKrns
    context: $context
    prependFilter: $prependFilter
    lastCreatedAt: $lastCreatedAt
  ) {
    __typename
    items {
      ...transactionStateV2MasterOutput
      ... on TransactionStateV2MasterOutput {
        groupHeader { ...groupHeader }
        label { ...label }
      }
    }
    paginationToken
  }
}

fragment label on TransactionStateV2Label {
  text backgroundColorToken
}
fragment groupHeader on TransactionStateGroupHeader {
  colorToken headerKey text textToken
}
fragment transactionStateV2MasterOutput on TransactionStateV2MasterOutput {
  __typename title uniqueId transactionKrn captureKrn isPending createdAt
  rootCreatedAt disputeId
  avatar { ...avatar }
  subtitle { ...subtitle }
  amount { ...amount }
  buttonsV2 { ...button }
  secondaryButtons { ...button }
  staticMapV2 { ...staticMapV2 }
}
fragment subtitle on TransactionStateV2Subtitle {
  cardValue colorToken icon
  remoteIcon { url fallbackCharacter size hasBorder backgroundColorToken }
  text textToken
}
fragment avatar on TransactionStateV2Avatar {
  logoUrl { url x1 { url } x2 { url } x3 { url } }
  fallbackCharacter backgroundImages { name images { url format } }
  lineItemsCount klarnaCardId oneCardKrn iconSize avatarType
}
fragment staticMapV2 on TransactionStateStaticMap {
  trackingId carrier { logo name slug }
  origin
  checkpoint { id coordinates { longitude latitude } type }
  deliveryStatus
}
fragment amount on TransactionStateV2Amount {
  __typename amount spanAmount secondAmount currentAmount originalAmount
  isAmountLineThrough isSecondAmountLineThrough hasPlus amountColorToken
  amountTextToken currency amountText amountTextColor
  countdown { ...countdown }
}
fragment countdown on TransactionStateCountdown { to template }
fragment button on TransactionStateActionButton {
  key props { text serializedPayload variant }
}
"""
# Where Klarna serves merchants' logos; its own app icons live elsewhere (x.klarnacdn.net/klapp).
MERCHANT_LOGOS = "https://assets.klarnacdn.net/"


def _cookie_value(cookie_str: str, key: str) -> str | None:
  """Extract a single cookie value from a Cookie header string."""
  for part in cookie_str.split(";"):
    k, _, v = part.strip().partition("=")
    if k.strip() == key:
      return v.strip()
  return None


def _build_klarna_headers(authorization: str, cookie: str | None) -> dict[str, str]:
  session_id = _cookie_value(cookie, "sessionId") if cookie else None
  device_id = _cookie_value(cookie, "kdid") if cookie else None
  headers: dict[str, str] = {
    "Authorization": authorization,
    "Content-Type": "application/json",
    "Accept": "*/*",
    "Origin": "https://app.klarna.com",
    "Referer": "https://app.klarna.com/manage-payments/one-tab-purchases",
    "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/148.0.0.0 Safari/537.36",
    "x-klarna-app-client": "klapp",
    "x-klarna-app-platform": "web",
    "x-klarna-market": "SE",
    "x-klarna-client-flavor": "pink",
    "x-klarna-client-target": "app",
    "x-klarna-app-locale": "en-SE",
    "x-klarna-app-ppe": "false",
    "x-klarna-app-release": "26.21.113+13",
    "x-klarna-app-version": "92dff7c76a2",
    "x-klarna-app-timezone": "Europe/Stockholm",
    "x-klarna-advertising-consent": "false",
    "klarna-correlation-id": str(uuid.uuid4()),
    "x-started-at": str(int(time.time() * 1000)),
  }
  if cookie:
    headers["Cookie"] = cookie
  if session_id:
    headers["x-klarna-app-session-id"] = session_id
  if device_id:
    headers["x-klarna-app-device-id"] = device_id
  return headers


def items_from(response: dict[str, Any]) -> list[dict[str, Any]]:
  """The purchases in one of Klarna's transactionList_allList responses."""
  if "errors" in response:
    raise ValidationError(f"Klarna GraphQL errors: {response['errors']}")
  try:
    return list(response["data"]["transactionsList"]["items"])
  except (KeyError, TypeError) as e:
    raise ValidationError("Klarna's purchases weren't in the expected shape.", status_code=422) from e


async def fetch_klarna_items(
  authorization: str,
  cookie: str | None,
  max_pages: int = 20,
) -> list[dict[str, Any]]:
  """Fetch all transaction items from Klarna, paginating up to max_pages."""
  headers = _build_klarna_headers(authorization, cookie)
  all_items: list[dict[str, Any]] = []
  pagination_token: int | None = 0

  async with httpx.AsyncClient(timeout=15.0) as http:
    for _ in range(max_pages):
      if pagination_token is None:
        break

      payload = {
        "query": GRAPHQL_QUERY,
        "variables": {
          "page": {"token": pagination_token, "limit": 100},
          "filter": {"filterName": "internalCaptured"},
          "prependFilter": {"filterName": "unCaptured"},
          "context": "DEFAULT",
        },
      }

      try:
        response = await http.post(KLARNA_URL, json=payload, headers=headers)
      except httpx.RequestError as e:
        raise ServiceUnavailableError("Klarna is unavailable right now.", status_code=502) from e

      if response.status_code != 200:
        raise ServiceUnavailableError(
          f"Klarna returned {response.status_code}: {response.text[:500]}",
          status_code=response.status_code,
        )

      data = response.json()
      all_items.extend(items_from(data))
      pagination_token = data["data"]["transactionsList"].get("paginationToken")

  return all_items


def plan(item: dict[str, Any]) -> str | None:
  """How the purchase is paid, as Klarna's app shows it under the merchant ("Pay in 30 days")."""
  subtitle = item.get("subtitle") or []
  for part in subtitle if isinstance(subtitle, list) else [subtitle]:
    text = (part or {}).get("text")
    if text and not _CLOCK.match(text):
      return text
  return None


def declined(item: dict[str, Any]) -> bool:
  """A card payment Klarna refused ("Insufficient balance", "Frozen card"); no money moved."""
  return (item.get("avatar") or {}).get("avatarType") == "REJECTED_CARD"


def cancelled(item: dict[str, Any]) -> bool:
  """A purchase Klarna struck through after it went ahead, so nothing is owed for it any more."""
  return bool((item.get("amount") or {}).get("isAmountLineThrough"))


def dedup_hash(unique_id: str) -> str:
  return hashlib.sha256(f"klarna:{unique_id}".encode()).hexdigest()


def is_pay_later(item: dict[str, Any], billed: Collection[str] = ()) -> bool:
  """Anything not paid at purchase, including plans Klarna adds later: a missed purchase is worse than an odd one.

  `billed` are the purchases Klarna's payments page has a bill for: Klarna sometimes leaves the plan's name out."""
  if item.get("captureKrn") in billed:
    return True
  item_plan = plan(item)
  return item_plan is not None and item_plan.lower() not in PAID_AT_PURCHASE


def merchant_logo(item: dict[str, Any]) -> str | None:
  """The merchant's logo on Klarna's image CDN; Klarna's own icons, such as the card's, aren't one."""
  sizes = (item.get("avatar") or {}).get("logoUrl") or {}
  avatar_logo = sizes.get("x3") or sizes.get("x2") or {}
  icon = (((item.get("icon") or {}).get("value") or {}).get("icon") or {}).get("value") or {}
  for url in (avatar_logo.get("url"), icon.get("url") if isinstance(icon, dict) else None):
    if isinstance(url, str) and url.startswith(MERCHANT_LOGOS) and "/image/" in url:
      return url
  return None


async def fetch_klarna_purchases(authorization: str, cookie: str | None, *, since: date, max_pages: int = 25) -> list[dict[str, Any]]:
  """Every purchase in Klarna's app back to `since`, newest first, however it was paid."""
  headers = _build_klarna_headers(authorization, cookie)
  purchases: list[dict[str, Any]] = []
  page: dict[str, Any] = {"limit": 20}
  async with httpx.AsyncClient(timeout=15.0) as http:
    for _ in range(max_pages):
      body = {"context": "DEFAULT", "filter": {"filterName": "internalCaptured"}, "page": page}
      try:
        response = await http.post(PURCHASES_URL, json=body, headers=headers)
      except httpx.RequestError as e:
        raise ServiceUnavailableError("Klarna is unavailable right now.", status_code=502) from e
      if response.status_code != 200:
        raise ServiceUnavailableError(f"Klarna returned {response.status_code}", status_code=response.status_code)
      data = response.json()
      items = data.get("items") or []
      purchases.extend(items)
      cursor = data.get("cursor")
      if not items or not cursor or (_day(items[-1]) or since) < since:
        break
      page = {"limit": 20, "cursor": cursor}
  return purchases


def _day(purchase: dict[str, Any]) -> date | None:
  """The day Klarna's app lists the purchase under, which is the day its bank books it."""
  try:
    return date.fromisoformat((purchase.get("groupHeader") or {}).get("headerKey") or "")
  except ValueError:
    return None


async def logos_missing_since(session: AsyncSession, user_id: UUID) -> date | None:
  """The day of the oldest payment from the Klarna balance without a merchant's logo; None when every one has it."""
  missing = await TransactionRepository.from_session(session).payments_without_logo(user_id, bank_name="Klarna")
  return min((t.transaction_date for t in missing), default=None)


async def add_merchant_logos(session: AsyncSession, *, user_id: UUID, purchases: list[dict[str, Any]]) -> int:
  """Gives what was paid from the Klarna balance, imported through the bank without logos, the ones Klarna's app shows."""
  missing = await TransactionRepository.from_session(session).payments_without_logo(user_id, bank_name="Klarna")
  logos: dict[tuple[date | None, int | None, str | None], set[str | None]] = {}
  for purchase in purchases:
    amount = purchase.get("amount") or {}
    if declined(purchase) or cancelled(purchase) or amount.get("hasPlus"):
      continue
    paid = amount.get("rawAmount") or {}
    logos.setdefault((_day(purchase), paid.get("amount"), paid.get("currency")), set()).add(merchant_logo(purchase))
  added = 0
  for transaction in missing:
    match list(logos.get((transaction.transaction_date, transaction.amount, transaction.currency), ())):
      # Two merchants with the same sum on the same day can't be told apart.
      case [str(logo)]:
        transaction.logo_url = logo
        added += 1
  await session.flush()
  return added


def map_to_parsed(item: dict[str, Any]) -> ParsedTransaction | None:
  """Map a single Klarna item to ParsedTransaction. Returns None if the item should be skipped."""
  # Skip rejected/failed authorisations — these never settled
  amount = item.get("amount") or {}
  if amount.get("isAmountLineThrough"):
    return None
  if item.get("isPending"):
    return None
  avatar = item.get("avatar") or {}
  if avatar.get("avatarType") == "REJECTED_CARD":
    return None

  # What is still owed after returns; Klarna lowers it in place, and can take it below zero.
  amount_minor: int | None = amount.get("currentAmount")
  currency: str | None = amount.get("currency")
  unique_id: str | None = item.get("uniqueId")
  created_at: str | None = item.get("createdAt")
  title: str = item.get("title") or "Unknown"

  if amount_minor is None or not currency or not unique_id or not created_at:
    return None

  created = datetime.fromisoformat(created_at)
  tx_date = (created if created.tzinfo else created.replace(tzinfo=UTC)).astimezone(KLARNA_TIMEZONE).date()
  credit = bool(amount.get("hasPlus")) != (amount_minor < 0)
  direction = TransactionDirection.credit if credit else TransactionDirection.debit
  amount_minor = abs(amount_minor)

  return ParsedTransaction(
    transaction_date=tx_date,
    amount_minor=amount_minor,
    currency=currency,
    direction=direction,
    dedup_hash=dedup_hash(unique_id),
    description=title,
    raw_data=item,
    logo_url=merchant_logo(item),
  )


@dataclass(frozen=True, slots=True)
class KlarnaPayments:
  """What Klarna's payments page shows: what's left to pay, and the payments made."""

  owed: int
  completed: list[dict[str, Any]]
  # The captureKrn of every purchase with a bill, paid or not.
  billed: frozenset[str] = frozenset()


def _purchases_billed(payment_items: Iterable[dict[str, Any]]) -> set[str]:
  values = [action.get("value") or {} for item in payment_items for action in item.get("actions") or []]
  return {value["capture_krn"] for value in values if value.get("capture_krn")}


def _paid_later(payment_item: dict[str, Any]) -> bool:
  parts = ((payment_item.get("metadata") or {}).get("unique_id") or "").split(":")
  return len(parts) > 1 and parts[1] in PAID_LATER_KINDS


def payments_from(active: dict[str, Any], completed: dict[str, Any]) -> KlarnaPayments:
  """What Klarna's two payment responses say."""
  try:
    owed = int(active["data"]["metadata"]["amounts"]["total_you_owe"]["amount"])
    paid = list(completed["data"].get("payment_items") or [])
    billed = _purchases_billed(active["data"].get("payment_items") or []) | _purchases_billed(filter(_paid_later, paid))
    return KlarnaPayments(owed=owed, completed=paid, billed=frozenset(billed))
  except (AttributeError, KeyError, TypeError, ValueError) as e:
    raise ValidationError("Klarna's payments weren't in the expected shape.", status_code=422) from e


async def fetch_klarna_payments(authorization: str, cookie: str | None) -> KlarnaPayments:
  headers = _build_klarna_headers(authorization, cookie)
  async with httpx.AsyncClient(timeout=15.0) as http:
    try:
      active = await http.get(f"{PAYMENTS_URL}/active", headers=headers)
      completed = await http.post(f"{PAYMENTS_URL}/completed", headers=headers)
    except httpx.RequestError as e:
      raise ServiceUnavailableError("Klarna is unavailable right now.", status_code=502) from e
  for response in (active, completed):
    if response.status_code != 200:
      raise ServiceUnavailableError(f"Klarna returned {response.status_code}: {response.text[:500]}", status_code=response.status_code)
  return payments_from(active.json(), completed.json())


def payment_to_parsed(item: dict[str, Any]) -> ParsedTransaction | None:
  """A completed payment of a pay later purchase, as money into the pay later account."""
  metadata = item.get("metadata") or {}
  unique_id: str = metadata.get("unique_id") or ""
  amount = metadata.get("amount") or {}
  if not _paid_later(item) or metadata.get("section_id") == "completed-subsection-in-progress":
    return None
  if not amount.get("amount") or not amount.get("currency") or not metadata.get("calendar_date"):
    return None
  title = (item.get("title") or {}).get("value") or "Klarna"
  return ParsedTransaction(
    transaction_date=date.fromisoformat(metadata["calendar_date"]),
    amount_minor=int(amount["amount"]),
    currency=amount["currency"],
    direction=TransactionDirection.credit,
    dedup_hash=hashlib.sha256(f"klarna-payment:{unique_id}".encode()).hexdigest(),
    description=f"Payment for {title}",
    raw_data=item,
    logo_url=merchant_logo(item),
  )


@dataclass(frozen=True, slots=True)
class PayLaterImport:
  created: int
  updated: int
  paid_at_purchase: int
  declined: int
  payments: int
  owed: int | None
  # What Bessel owes minus what Klarna says is owed; anything but 0 means a purchase or payment is missing.
  drift: int | None
  unrecognized_plans: list[str] = field(default_factory=list)


async def _reconcile(session: AsyncSession, state: KlarnaPayLater, owed: int, *, now: datetime) -> int:
  """Compares the account with what Klarna says is owed; the first time sets its starting balance to match."""
  bank_account = await BankAccountRepository.from_session(session).get_by_id(state.bank_account_id)
  assert bank_account is not None
  net = (await TransactionRepository.from_session(session).net_balances_by_account([bank_account.id])).get(bank_account.id, 0)
  # Older payments, such as statements from before Klarna's list starts, aren't in Bessel: the anchor covers them.
  if state.balance_anchored_at is None:
    bank_account.base_balance = -owed - net
    state.balance_anchored_at = now
  drift = -(bank_account.base_balance + net) - owed
  state.owed, state.balance_drift = owed, drift
  return drift


async def import_pay_later(
  session: AsyncSession,
  *,
  user_id: UUID,
  bank_account_id: UUID,
  items: list[dict[str, Any]],
  payments: KlarnaPayments | None = None,
  now: datetime,
) -> PayLaterImport:
  """Imports the purchases Klarna lets the user pay later and their payments, and checks the result against what Klarna says is owed."""
  refused = [item for item in items if declined(item)]
  billed = payments.billed if payments else frozenset()
  transactions = TransactionRepository.from_session(session)
  # Whatever Klarna says about them now, purchases imported before are followed for returns and cancellations.
  known = await transactions.imported_hashes(bank_account_id, [dedup_hash(item["uniqueId"]) for item in items if item.get("uniqueId")])
  pay_later = [
    item for item in items if not declined(item) and (is_pay_later(item, billed) or (item.get("uniqueId") and dedup_hash(item["uniqueId"]) in known))
  ]
  log.info("klarna_purchases_read", purchases=len(items), pay_later=len(pay_later), plans=dict(Counter(plan(item) or "none" for item in items)))
  parsed = [p for item in pay_later if (p := map_to_parsed(item)) is not None]
  paid = [p for item in (payments.completed if payments else []) if (p := payment_to_parsed(item)) is not None]
  # Cancelled after an earlier import: the row stays, owing nothing.
  struck = {dedup_hash(item["uniqueId"]): (0, TransactionDirection.debit) for item in pay_later if cancelled(item) and item.get("uniqueId")}
  created, payments_created = [
    (
      await transaction_service.import_transactions(
        session,
        bank_account_id=bank_account_id,
        bank_name="klarna",
        file_format="klarna_api",
        raw_content=json.dumps([p.raw_data for p in rows]),
        parsed=rows,
        user_id=user_id,
      )
    )[0]
    for rows in (parsed, paid)
  ]
  updated = await transactions.update_amounts(user_id, bank_account_id, {**struck, **{p.dedup_hash: (p.amount_minor, p.direction) for p in parsed}})
  repository = KlarnaPayLaterRepository.from_session(session)
  state = await repository.get_for_account(bank_account_id)
  if state is None:
    state = await repository.create(KlarnaPayLater(user_id=user_id, bank_account_id=bank_account_id), flush=True)
  state.last_imported_at, state.stale_notified_at = now, None
  drift = await _reconcile(session, state, payments.owed, now=now) if payments else None
  await session.flush()
  unrecognized = sorted({item_plan for item in pay_later if (item_plan := plan(item)) and not PAY_LATER_PLANS.match(item_plan)})
  return PayLaterImport(
    created=created,
    updated=updated,
    paid_at_purchase=len(items) - len(pay_later) - len(refused),
    declined=len(refused),
    payments=payments_created,
    owed=payments.owed if payments else None,
    drift=drift,
    unrecognized_plans=unrecognized,
  )
