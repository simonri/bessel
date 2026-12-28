import structlog
from api.bank_accounts.repository import BankAccountRepository
from api.common.utils import utc_now
from api.exceptions import ServiceUnavailableError, ValidationError
from api.klarna.schemas import KlarnaImportRequest, KlarnaImportResponse, KlarnaNeeds, KlarnaResponses
from api.klarna.service import (
  PayLaterImport,
  add_merchant_logos,
  fetch_klarna_items,
  fetch_klarna_payments,
  fetch_klarna_purchases,
  import_pay_later,
  items_from,
  logos_missing_since,
  payments_from,
)
from api.postgres import DBSession
from api.users.dependencies import CurrentDBUser
from fastapi import APIRouter

log = structlog.get_logger()

router = APIRouter(prefix="/klarna", tags=["klarna"])


def _require_bearer(authorization: str) -> None:
  if not authorization.lower().startswith("bearer "):
    raise ValidationError("Authorization must be a Bearer token")


def _summary(result: PayLaterImport) -> KlarnaImportResponse:
  return KlarnaImportResponse(
    created=result.created,
    updated=result.updated,
    paid_at_purchase=result.paid_at_purchase,
    declined=result.declined,
    payments=result.payments,
    owed=result.owed,
    drift=result.drift,
    unrecognized_plans=result.unrecognized_plans,
  )


@router.get("/needs", summary="Get What To Read From Klarna", response_model=KlarnaNeeds)
async def get_klarna_needs(session: DBSession, current_user: CurrentDBUser) -> KlarnaNeeds:
  return KlarnaNeeds(newest_purchases_since=await logos_missing_since(session, current_user.id))


@router.post("/import-responses", summary="Import Klarna's Responses", response_model=KlarnaImportResponse)
async def import_klarna_responses(body: KlarnaResponses, session: DBSession, current_user: CurrentDBUser) -> KlarnaImportResponse:
  """Imports what the app read from Klarna on the user's own device; the sign-in never comes here."""
  bank_account = await BankAccountRepository.from_session(session).get_owned_or_404(
    body.bank_account_id, current_user.id, not_found_message="Bank account not found"
  )
  items = [item for response in body.purchases for item in items_from(response)]
  payments = payments_from(body.active, body.completed)
  result = await import_pay_later(session, user_id=current_user.id, bank_account_id=bank_account.id, items=items, payments=payments, now=utc_now())
  await add_merchant_logos(session, user_id=current_user.id, purchases=[p for response in body.newest_purchases for p in response.get("items") or []])
  return _summary(result)


@router.post("/import", response_model=KlarnaImportResponse, deprecated=True)
async def import_klarna_transactions(
  body: KlarnaImportRequest,
  session: DBSession,
  current_user: CurrentDBUser,
) -> KlarnaImportResponse:
  """
  Reads Klarna with the user's sign-in and imports the pay later purchases.
  Only for desktop apps up to 0.1.72; later ones read on the device and use import-responses.
  """
  _require_bearer(body.authorization)

  bank_account = await BankAccountRepository.from_session(session).get_owned_or_404(
    body.bank_account_id, current_user.id, not_found_message="Bank account not found"
  )

  items = await fetch_klarna_items(body.authorization, body.cookie)
  payments = await fetch_klarna_payments(body.authorization, body.cookie)
  result = await import_pay_later(session, user_id=current_user.id, bank_account_id=bank_account.id, items=items, payments=payments, now=utc_now())
  try:
    if since := await logos_missing_since(session, current_user.id):
      purchases = await fetch_klarna_purchases(body.authorization, body.cookie, since=since)
      await add_merchant_logos(session, user_id=current_user.id, purchases=purchases)
  except ServiceUnavailableError:
    log.warning("klarna_logos_unavailable", exc_info=True)
  return _summary(result)
