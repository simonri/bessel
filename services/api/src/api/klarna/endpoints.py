import structlog
from api.bank_accounts.repository import BankAccountRepository
from api.common.utils import utc_now
from api.exceptions import ServiceUnavailableError, ValidationError
from api.klarna.schemas import KlarnaImportRequest, KlarnaImportResponse
from api.klarna.service import add_merchant_logos, fetch_klarna_items, fetch_klarna_payments, import_pay_later
from api.postgres import DBSession
from api.users.dependencies import CurrentDBUser
from fastapi import APIRouter

log = structlog.get_logger()

router = APIRouter(prefix="/klarna", tags=["klarna"])


def _require_bearer(authorization: str) -> None:
  if not authorization.lower().startswith("bearer "):
    raise ValidationError("Authorization must be a Bearer token")


@router.post("/import", response_model=KlarnaImportResponse)
async def import_klarna_transactions(
  body: KlarnaImportRequest,
  session: DBSession,
  current_user: CurrentDBUser,
) -> KlarnaImportResponse:
  """
  Fetch Klarna purchases and import the pay later ones into Bessel.
  Skips rejected (isAmountLineThrough) and pending purchases, and ones paid at purchase.
  """
  _require_bearer(body.authorization)

  bank_account = await BankAccountRepository.from_session(session).get_owned_or_404(
    body.bank_account_id, current_user.id, not_found_message="Bank account not found"
  )

  items = await fetch_klarna_items(body.authorization, body.cookie)
  payments = await fetch_klarna_payments(body.authorization, body.cookie)
  result = await import_pay_later(session, user_id=current_user.id, bank_account_id=bank_account.id, items=items, payments=payments, now=utc_now())
  try:
    await add_merchant_logos(session, user_id=current_user.id, authorization=body.authorization, cookie=body.cookie)
  except ServiceUnavailableError:
    log.warning("klarna_logos_unavailable", exc_info=True)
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
