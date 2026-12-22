from datetime import date

import pytest
from api.exceptions import ValidationError
from api.models.bank_account import BankAccount
from api.models.transaction import TransactionDirection
from api.models.user import User
from api.postgres import AsyncSession
from api.tests.fixtures.database import SaveFixture
from api.transactions.parsers.base import ParsedTransaction
from api.transactions.parsers.csv_parser import _BREAK, _join_broken_rows
from api.transactions.service import transaction_service


class TestBrokenRows:
  def test_a_field_over_several_lines_is_one_row(self) -> None:
    lines = ["Datum;Text;Belopp\n", "2026-10-01;Betalning\n", "utland\n", "Mottagare: Shop;-5\n", "2026-10-02;ICA;-7\n"]
    rows = _join_broken_rows(lines, ";").splitlines()
    assert rows == ["Datum;Text;Belopp", f"2026-10-01;Betalning{_BREAK}utland{_BREAK}Mottagare: Shop;-5", "2026-10-02;ICA;-7"]

  def test_a_file_of_lines_that_never_complete_a_row_is_refused(self) -> None:
    # Joining them all made one upload take hours of the API's only worker.
    header = ";".join(f"c{i}" for i in range(50)) + "\n"
    with pytest.raises(ValidationError):
      _join_broken_rows([header] + ["x\n"] * 100_000, ";")


@pytest.mark.asyncio
async def test_years_of_transactions_are_imported_at_once(session: AsyncSession, save_fixture: SaveFixture, user: User) -> None:
  account = BankAccount(name="Everyday", subtype="checking", currency="SEK", user_id=user.id)
  await save_fixture(account)
  parsed = [ParsedTransaction(date(2024, 1, 1), 100, "SEK", TransactionDirection.debit, f"row:{n}", "Shop", {}) for n in range(2500)]

  async def imported() -> tuple[int, int]:
    return await transaction_service.import_transactions(
      session, bank_account_id=account.id, bank_name="test", file_format="csv", raw_content="", parsed=parsed, user_id=user.id
    )

  assert await imported() == (2500, 0)
  assert await imported() == (0, 2500)
