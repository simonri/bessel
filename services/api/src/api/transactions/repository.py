import re
from collections.abc import AsyncIterator, Sequence
from datetime import date
from typing import Any, NamedTuple
from uuid import UUID

from api.common.repository.base import RepositoryBase, RepositoryIDMixin
from api.models.bank_account import INVESTMENT_SUBTYPES, BankAccount
from api.models.bank_connection import BankConnection, BankConnectionAccount
from api.models.bank_profile import BankProfile
from api.models.category import Category
from api.models.document import Document, TransactionDocument
from api.models.import_batch import ImportBatch
from api.models.raw_transaction import RawTransaction
from api.models.transaction import Transaction, TransactionDirection
from api.models.transaction_name_rule import TransactionNameRule
from sqlalchemy import ColumnElement, Row, Select, and_, case, delete, exists, extract, false, func, or_, select, update
from sqlalchemy.dialects.postgresql import aggregate_order_by, distinct_on
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.orm import aliased


class ReportRow(NamedTuple):
  transaction_date: date
  currency: str
  direction: TransactionDirection
  amount: int
  description: str | None
  category_id: UUID | None
  category_name: str | None
  category_color: str | None
  # A credit under a description the user was also charged under: money back, not income.
  refund: bool


class ExportRow(NamedTuple):
  transaction_date: date
  account: str
  description: str | None
  name: str | None
  category: str | None
  amount: int
  currency: str
  direction: TransactionDirection
  # Marked as the company's, or on one of the company's accounts: the same line the company filter draws.
  company: bool
  transfer: bool
  note: str | None
  # The invoices and receipts kept with it, oldest first.
  document_ids: list[UUID]
  document_filenames: list[str]


class RuleCandidate(NamedTuple):
  id: UUID
  description: str | None
  direction: TransactionDirection
  company_account: bool


class RecurringRow(NamedTuple):
  id: UUID
  transaction_date: date
  amount: int
  currency: str
  direction: TransactionDirection
  name: str | None
  description: str | None
  bank_account_id: UUID
  # The company's money: on a company account, or a company cost paid privately.
  business: bool
  logo_url: str | None = None


class RuleMatch(NamedTuple):
  """A transaction a rule could sort, with what it has now, for previewing a rule."""

  id: UUID
  description: str | None
  direction: TransactionDirection
  company_account: bool
  transaction_date: date
  name: str | None
  amount: int
  currency: str
  category_id: UUID | None
  category_rule_id: UUID | None


class TransferCandidate(NamedTuple):
  id: UUID
  bank_account_id: UUID
  amount: int
  currency: str
  direction: TransactionDirection
  transaction_date: date
  # Whether the account is the company's; money only moves "between own accounts" on one side of that line.
  business: bool = False


def _counted_in_reports[*Ts](statement: Select[*Ts]) -> Select[*Ts]:
  """The user's own income and spending: no investment or company accounts, transfers between own accounts, or excluded categories."""
  return statement.join(BankAccount, Transaction.bank_account_id == BankAccount.id).where(
    BankAccount.subtype.not_in(INVESTMENT_SUBTYPES),
    BankAccount.is_business.is_(False),
    Transaction.transfer_id.is_(None),
    or_(Category.id.is_(None), Category.excluded.is_(False)),
  )


def _company() -> ColumnElement[bool]:
  """The company's money: on one of its accounts, or a company cost the user paid privately."""
  return or_(Transaction.is_business.is_(True), Transaction.bank_account_id.in_(select(BankAccount.id).where(BankAccount.is_business.is_(True))))


def _renamable(adopt: Sequence[str]) -> ColumnElement[bool]:
  """What naming a bank text may change: rows without a name, named by a rule, or named by hand with one of `adopt`,
  such as the one renamed first, whose name the rule then took on. Any other name the user gave stays, and so does
  the bank's text where the user chose it over a name."""
  return and_(
    Transaction.name_cleared.is_(False),
    or_(Transaction.name.is_(None), Transaction.name_rule_id.is_not(None), Transaction.name.in_(adopt)),
  )


class TransactionRepository(RepositoryBase[Transaction], RepositoryIDMixin[Transaction, UUID]):
  model = Transaction

  async def report_rows(self, user_id: UUID, *, start: date, end: date) -> list[ReportRow]:
    """The user's own income and spending between two days (inclusive), with what each row counts as."""
    charged = aliased(Transaction)
    refund = (Transaction.direction == TransactionDirection.credit) & or_(
      exists().where(
        charged.user_id == Transaction.user_id,
        # Money back lands where it was charged; a generic text like "Överföring" elsewhere isn't a refund.
        charged.bank_account_id == Transaction.bank_account_id,
        charged.direction == TransactionDirection.debit,
        charged.description == Transaction.description,
        # A move to another own account charged nothing.
        charged.transfer_id.is_(None),
        charged.deleted_at.is_(None),
      ),
      # Filed under what it paid back, such as dinner a friend Swished for.
      Category.income.is_(False),
    )
    statement = _counted_in_reports(
      select(
        Transaction.transaction_date,
        Transaction.currency,
        Transaction.direction,
        Transaction.amount,
        # What the user calls it groups the summary, so two bank texts for one shop add up.
        func.coalesce(Transaction.name, Transaction.description),
        Transaction.category_id,
        Category.name,
        Category.color,
        refund.label("refund"),
      )
      .outerjoin(Category, (Transaction.category_id == Category.id) & (Category.user_id == Transaction.user_id))
      .where(
        Transaction.user_id == user_id,
        Transaction.deleted_at.is_(None),
        Transaction.transaction_date >= start,
        Transaction.transaction_date <= end,
      )
    )
    return [ReportRow(*row) for row in await self.session.execute(statement)]

  async def account_activity(self, account_ids: Sequence[UUID]) -> dict[UUID, tuple[date, date, int]]:
    """Each account's first and last transaction day, and how many it has."""
    if not account_ids:
      return {}
    statement = (
      select(Transaction.bank_account_id, func.min(Transaction.transaction_date), func.max(Transaction.transaction_date), func.count())
      .where(Transaction.bank_account_id.in_(account_ids), Transaction.deleted_at.is_(None))
      .group_by(Transaction.bank_account_id)
    )
    return {account_id: (first, last, count) for account_id, first, last, count in await self.session.execute(statement)}

  async def flows_by_type(self, account_ids: Sequence[UUID]) -> dict[UUID, dict[str, dict[int, int]]]:
    """Per account, the net amount of each kind of movement per year: credits positive, debits negative."""
    if not account_ids:
      return {}
    year = extract("year", Transaction.transaction_date)
    net = func.sum(case((Transaction.direction == TransactionDirection.credit, Transaction.amount), else_=-Transaction.amount))
    statement = (
      select(Transaction.bank_account_id, Transaction.transaction_type, year, net)
      .where(Transaction.bank_account_id.in_(account_ids), Transaction.deleted_at.is_(None), Transaction.transaction_type.is_not(None))
      .group_by(Transaction.bank_account_id, Transaction.transaction_type, year)
    )
    flows: dict[UUID, dict[str, dict[int, int]]] = {}
    for account_id, kind, in_year, total in await self.session.execute(statement):
      flows.setdefault(account_id, {}).setdefault(kind or "", {})[int(in_year)] = int(total)
    return flows

  async def yearly_net_by_movement(self, account_ids: Sequence[UUID]) -> list[tuple[UUID, str, str | None, int, int]]:
    """Per account, the net of each kind and text of a broker's movement per year: credits positive, debits negative."""
    if not account_ids:
      return []
    year = extract("year", Transaction.transaction_date)
    net = func.sum(case((Transaction.direction == TransactionDirection.credit, Transaction.amount), else_=-Transaction.amount))
    statement = (
      select(Transaction.bank_account_id, Transaction.transaction_type, Transaction.description, year, net)
      .where(Transaction.bank_account_id.in_(account_ids), Transaction.deleted_at.is_(None), Transaction.transaction_type.is_not(None))
      .group_by(Transaction.bank_account_id, Transaction.transaction_type, Transaction.description, year)
    )
    return [(account_id, kind, text, int(in_year), int(total)) for account_id, kind, text, in_year, total in await self.session.execute(statement)]

  async def monthly_net_by_account(self, account_ids: Sequence[UUID]) -> list[tuple[UUID, date, int]]:
    """Each account's credits minus debits per month, keyed by the month's first day."""
    if not account_ids:
      return []
    month = func.date_trunc("month", Transaction.transaction_date)
    net = func.sum(case((Transaction.direction == TransactionDirection.credit, Transaction.amount), else_=-Transaction.amount))
    statement = (
      select(Transaction.bank_account_id, month, net)
      .where(Transaction.bank_account_id.in_(account_ids), Transaction.deleted_at.is_(None))
      .group_by(Transaction.bank_account_id, month)
      .order_by(month)
    )
    return [(account_id, first.date(), int(total)) for account_id, first, total in await self.session.execute(statement)]

  async def daily_net_by_account(self, account_ids: Sequence[UUID], *, transaction_types: Sequence[str] | None = None) -> list[tuple[UUID, date, int]]:
    """Each account's credits minus debits per day, optionally only of the given kinds."""
    if not account_ids:
      return []
    net = func.sum(case((Transaction.direction == TransactionDirection.credit, Transaction.amount), else_=-Transaction.amount))
    statement = (
      select(Transaction.bank_account_id, Transaction.transaction_date, net)
      .where(Transaction.bank_account_id.in_(account_ids), Transaction.deleted_at.is_(None))
      .group_by(Transaction.bank_account_id, Transaction.transaction_date)
    )
    if transaction_types is not None:
      statement = statement.where(Transaction.transaction_type.in_(transaction_types))
    return [(account_id, day, int(total)) for account_id, day, total in await self.session.execute(statement)]

  async def latest_import_bank_by_account(self, account_ids: Sequence[UUID]) -> dict[UUID, str]:
    """The bank whose export file each account's newest imported transaction came from."""
    if not account_ids:
      return {}
    statement = (
      select(Transaction.bank_account_id, ImportBatch.bank_name)
      .join(RawTransaction, RawTransaction.id == Transaction.raw_id)
      .join(ImportBatch, ImportBatch.id == RawTransaction.batch_id)
      .where(Transaction.bank_account_id.in_(account_ids), Transaction.deleted_at.is_(None))
      .order_by(Transaction.bank_account_id, Transaction.transaction_date.desc())
      .ext(distinct_on(Transaction.bank_account_id))
    )
    return dict((await self.session.execute(statement)).all())

  async def count_left_out_as_transfers(self, user_id: UUID, *, start: date, end: date) -> int:
    statement = select(func.count()).where(
      Transaction.user_id == user_id,
      Transaction.deleted_at.is_(None),
      Transaction.transfer_id.is_not(None),
      Transaction.transaction_date >= start,
      Transaction.transaction_date <= end,
    )
    return (await self.session.execute(statement)).scalar_one()

  def get_filtered_statement(
    self,
    user_id: UUID,
    *,
    bank_account_ids: Sequence[UUID] | None = None,
    category_ids: Sequence[UUID] | None = None,
    uncategorized: bool = False,
    direction: TransactionDirection | str | None = None,
    search: str | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
    is_business: bool | None = None,
    transfers: bool | None = None,
    missing_documents: bool = False,
    tags: Sequence[str] | None = None,
    to_review: bool = False,
  ) -> Select[Transaction]:
    statement = self.get_base_statement().where(Transaction.user_id == user_id)
    if bank_account_ids:
      statement = statement.where(Transaction.bank_account_id.in_(bank_account_ids))
    if category_ids:
      statement = statement.where(Transaction.category_id.in_(category_ids))
    investment_accounts = select(BankAccount.id).where(BankAccount.subtype.in_(INVESTMENT_SUBTYPES))
    if uncategorized:
      # Only what still needs one: a move between own accounts and a broker's movement are filed already.
      statement = statement.where(
        Transaction.category_id.is_(None),
        Transaction.transfer_id.is_(None),
        Transaction.bank_account_id.not_in(investment_accounts),
      )
    if missing_documents:
      # Only purchases can have an invoice or receipt: not money in, moves between own accounts, or a broker's movements.
      statement = statement.where(
        ~exists().where(TransactionDocument.transaction_id == Transaction.id),
        Transaction.direction == TransactionDirection.debit,
        Transaction.transfer_id.is_(None),
        Transaction.bank_account_id.not_in(investment_accounts),
      )
    if direction:
      statement = statement.where(Transaction.direction == direction)
    if search:
      statement = statement.where(or_(*(column.icontains(search, autoescape=True) for column in (Transaction.description, Transaction.name, Transaction.note))))
    if date_from:
      statement = statement.where(Transaction.transaction_date >= date_from)
    if date_to:
      statement = statement.where(Transaction.transaction_date <= date_to)
    if is_business is not None:
      statement = statement.where(_company() if is_business else ~_company())
    if transfers is not None:
      statement = statement.where(Transaction.transfer_id.is_not(None) if transfers else Transaction.transfer_id.is_(None))
    if tags:
      statement = statement.where(Transaction.tags.overlap(list(tags)))
    if to_review:
      # A broker's movements are filed by their kind already, and would bury the rest.
      statement = statement.where(Transaction.reviewed.is_(False), Transaction.bank_account_id.not_in(investment_accounts))
    return statement

  async def tag_usage(self, user_id: UUID) -> list[str]:
    """The user's tags, most used first."""
    tag = func.unnest(Transaction.tags).label("tag")
    used = select(tag).where(Transaction.user_id == user_id).subquery()
    statement = select(used.c.tag).group_by(used.c.tag).order_by(func.count().desc(), used.c.tag)
    return list((await self.session.execute(statement)).scalars())

  async def tag_totals(
    self, user_id: UUID, *, date_from: date | None, date_to: date | None, is_business: bool | None
  ) -> list[tuple[str, str, TransactionDirection, int, int]]:
    """(tag, currency, direction, total, count) of the user's tagged transactions, leaving out moves between own accounts."""
    filtered = self.get_filtered_statement(user_id, date_from=date_from, date_to=date_to, is_business=is_business, transfers=False).subquery()
    tagged = select(func.unnest(filtered.c.tags).label("tag"), filtered.c.currency, filtered.c.direction, filtered.c.amount).subquery()
    statement = select(tagged.c.tag, tagged.c.currency, tagged.c.direction, func.sum(tagged.c.amount), func.count()).group_by(
      tagged.c.tag, tagged.c.currency, tagged.c.direction
    )
    return [(tag, currency, direction, int(total), count) for tag, currency, direction, total, count in await self.session.execute(statement)]

  async def owned_by_ids(self, user_id: UUID, ids: Sequence[UUID]) -> Sequence[Transaction]:
    return await self.get_all(self.get_base_statement().where(Transaction.user_id == user_id, Transaction.id.in_(ids)))

  async def set_reviewed(self, user_id: UUID, ids: Sequence[UUID], *, reviewed: bool) -> int:
    statement = update(Transaction).where(Transaction.user_id == user_id, Transaction.id.in_(ids)).values(reviewed=reviewed)
    return await self.execute_for_rowcount(statement)

  async def stream_export_rows(self, filtered: Select[tuple[Transaction]], *, batch_size: int = 500) -> AsyncIterator[ExportRow]:
    """The transactions `filtered` picks, oldest first, read from the database a batch at a time."""
    # Aliased: the filters' own subqueries on bank accounts would otherwise correlate with this join and lose their FROM.
    account = aliased(BankAccount)
    category = aliased(Category)

    def documents(column: ColumnElement[Any]) -> ColumnElement[Any]:
      return (
        select(func.array_agg(aggregate_order_by(column, TransactionDocument.created_at, Document.id)))
        .select_from(TransactionDocument)
        .join(Document, Document.id == TransactionDocument.document_id)
        .where(TransactionDocument.transaction_id == Transaction.id, Document.deleted_at.is_(None))
        .scalar_subquery()
      )

    statement = (
      filtered.with_only_columns(
        Transaction.transaction_date,
        account.name,
        Transaction.description,
        Transaction.name,
        category.name,
        Transaction.amount,
        Transaction.currency,
        Transaction.direction,
        or_(Transaction.is_business, account.is_business),
        Transaction.transfer_id.is_not(None),
        Transaction.note,
        documents(Document.id),
        documents(Document.filename),
      )
      .join(account, account.id == Transaction.bank_account_id)
      .outerjoin(category, category.id == Transaction.category_id)
      .order_by(None)
      .order_by(Transaction.transaction_date, Transaction.id)
      .execution_options(yield_per=batch_size)
    )
    async for row in await self.session.stream(statement):
      yield ExportRow._make((*row[:-2], row[-2] or [], row[-1] or []))

  async def create_import_batch(self, batch: ImportBatch) -> ImportBatch:
    self.session.add(batch)
    await self.session.flush()
    return batch

  async def create_raw_transactions(self, raw_transactions: Sequence[RawTransaction]) -> None:
    self.session.add_all(raw_transactions)
    await self.session.flush()

  async def transfer_candidates(self, user_id: UUID, *, since: date | None) -> list[TransferCandidate]:
    """Unpaired, uncategorized transactions; a category the user chose is never overridden."""
    statement = (
      select(
        Transaction.id,
        Transaction.bank_account_id,
        Transaction.amount,
        Transaction.currency,
        Transaction.direction,
        Transaction.transaction_date,
        BankAccount.is_business,
      )
      .join(BankAccount, BankAccount.id == Transaction.bank_account_id)
      .where(
        Transaction.user_id == user_id,
        Transaction.deleted_at.is_(None),
        Transaction.transfer_id.is_(None),
        Transaction.not_a_transfer.is_(False),
        # A category a rule chose may still turn out to be one side of a transfer; one the user chose never is.
        or_(Transaction.category_id.is_(None), Transaction.category_rule_id.is_not(None)),
        # Card purchases, never money moving out to another of the user's accounts.
        ~((BankAccount.subtype == "credit_card") & (Transaction.direction == TransactionDirection.debit)),
      )
    )
    if since is not None:
      statement = statement.where(Transaction.transaction_date >= since)
    return [TransferCandidate(*row) for row in await self.session.execute(statement)]

  async def recurring_rows(self, user_id: UUID, *, since: date) -> list[RecurringRow]:
    """Money that could repeat: not moves between own accounts, a broker's movements, or repayments of a card or pay later
    as the card sees them. Paying off a card or pay later, such as a Klarna instalment, stays a bill on the paying side."""
    partner = aliased(Transaction)
    partner_account = aliased(BankAccount)
    # Only the paying side: a card's own credits are left out below, and its debits never pair.
    pays_off_credit = exists().where(
      partner.transfer_id == Transaction.transfer_id,
      partner.id != Transaction.id,
      partner_account.id == partner.bank_account_id,
      partner_account.subtype == "credit_card",
    )
    statement = (
      select(
        Transaction.id,
        Transaction.transaction_date,
        Transaction.amount,
        Transaction.currency,
        Transaction.direction,
        Transaction.name,
        Transaction.description,
        Transaction.bank_account_id,
        or_(BankAccount.is_business, Transaction.is_business),
        Transaction.logo_url,
      )
      .join(BankAccount, BankAccount.id == Transaction.bank_account_id)
      .where(
        Transaction.user_id == user_id,
        Transaction.deleted_at.is_(None),
        or_(Transaction.transfer_id.is_(None), pays_off_credit),
        Transaction.transaction_date >= since,
        BankAccount.deleted_at.is_(None),
        BankAccount.subtype.not_in(INVESTMENT_SUBTYPES),
        ~((BankAccount.subtype == "credit_card") & (Transaction.direction == TransactionDirection.credit)),
      )
      .order_by(Transaction.transaction_date, Transaction.id)
    )
    return [RecurringRow(*row) for row in await self.session.execute(statement)]

  @staticmethod
  def _sortable_by_rules[*Ts](statement: Select[*Ts], user_id: UUID) -> Select[*Ts]:
    """Transactions rules may sort: not investment accounts' buys and sells, nor paired transfers."""
    return statement.join(BankAccount, BankAccount.id == Transaction.bank_account_id).where(
      Transaction.user_id == user_id,
      Transaction.deleted_at.is_(None),
      Transaction.transfer_id.is_(None),
      BankAccount.subtype.not_in(INVESTMENT_SUBTYPES),
    )

  async def rule_candidates(self, user_id: UUID, *, since: date | None, ids: Sequence[UUID] | None = None) -> list[RuleCandidate]:
    """Uncategorized transactions a rule may sort."""
    statement = self._sortable_by_rules(select(Transaction.id, Transaction.description, Transaction.direction, BankAccount.is_business), user_id).where(
      Transaction.category_id.is_(None)
    )
    if since is not None:
      statement = statement.where(Transaction.transaction_date >= since)
    if ids is not None:
      statement = statement.where(Transaction.id.in_(ids))
    return [RuleCandidate(*row) for row in await self.session.execute(statement)]

  async def rule_matches(self, user_id: UUID, *, contains: str) -> list[RuleMatch]:
    """Transactions rules may sort whose description contains the text, categorized or not, newest first.
    Filtered loosely here and exactly by the rule's own matching after."""
    statement = (
      self._sortable_by_rules(
        select(
          Transaction.id,
          Transaction.description,
          Transaction.direction,
          BankAccount.is_business,
          Transaction.transaction_date,
          Transaction.name,
          Transaction.amount,
          Transaction.currency,
          Transaction.category_id,
          Transaction.category_rule_id,
        ),
        user_id,
      )
      .where(Transaction.description.icontains(contains, autoescape=True))
      .order_by(Transaction.transaction_date.desc(), Transaction.id)
    )
    return [RuleMatch(*row) for row in await self.session.execute(statement)]

  async def count_by_rule(self, user_id: UUID) -> dict[UUID, int]:
    """How many live transactions each rule has sorted."""
    statement = (
      select(Transaction.category_rule_id, func.count())
      .where(Transaction.user_id == user_id, Transaction.deleted_at.is_(None), Transaction.category_rule_id.is_not(None))
      .group_by(Transaction.category_rule_id)
    )
    return dict((await self.session.execute(statement)).all())

  async def count_by_category(self, user_id: UUID) -> dict[UUID, int]:
    statement = (
      select(Transaction.category_id, func.count())
      .where(Transaction.user_id == user_id, Transaction.deleted_at.is_(None), Transaction.category_id.is_not(None))
      .group_by(Transaction.category_id)
    )
    return dict((await self.session.execute(statement)).all())

  async def release_from_rule(self, user_id: UUID, rule_id: UUID) -> list[UUID]:
    """Takes back the category the rule gave; returns the transactions now waiting to be sorted again."""
    statement = (
      update(Transaction)
      .where(Transaction.user_id == user_id, Transaction.category_rule_id == rule_id)
      .values(category_id=None, category_rule_id=None)
      .returning(Transaction.id)
    )
    return list((await self.session.execute(statement)).scalars())

  async def move_category(self, user_id: UUID, source_id: UUID, target_id: UUID) -> int:
    """Moves every transaction in one category to another. A rule's choice stays the rule's, since its rules move too."""
    statement = update(Transaction).where(Transaction.user_id == user_id, Transaction.category_id == source_id).values(category_id=target_id)
    return await self.execute_for_rowcount(statement)

  async def set_category_from_rule(self, transaction_id: UUID, category_id: UUID, *, rule_id: UUID, mark_business: bool) -> None:
    values: dict[str, Any] = {"category_id": category_id, "category_rule_id": rule_id}
    if mark_business:
      values["is_business"] = True
    await self.session.execute(update(Transaction).where(Transaction.id == transaction_id).values(**values))

  async def set_transfer(self, user_id: UUID, ids: Sequence[UUID], transfer_id: UUID) -> int:
    statement = (
      update(Transaction)
      .where(Transaction.user_id == user_id, Transaction.id.in_(ids))
      .values(transfer_id=transfer_id, category_id=None, category_rule_id=None)
    )
    return await self.execute_for_rowcount(statement)

  async def unpair_transfer(self, user_id: UUID, transfer_id: UUID) -> int:
    """Splits a pair for good: both sides count again and are never paired again."""
    statement = update(Transaction).where(Transaction.user_id == user_id, Transaction.transfer_id == transfer_id).values(transfer_id=None, not_a_transfer=True)
    return await self.execute_for_rowcount(statement)

  async def imported_hashes(self, bank_account_id: UUID, dedup_hashes: Sequence[str]) -> set[str]:
    """Which of these the account already has."""
    statement = select(Transaction.dedup_hash).where(
      Transaction.bank_account_id == bank_account_id, Transaction.dedup_hash.in_(dedup_hashes), Transaction.deleted_at.is_(None)
    )
    return set((await self.session.execute(statement)).scalars())

  async def update_amounts(self, user_id: UUID, bank_account_id: UUID, amounts: dict[str, tuple[int, TransactionDirection]]) -> int:
    """Brings already imported rows up to date with their source, by dedup hash; returns how many changed."""
    changed = 0
    for dedup_hash, (amount, direction) in amounts.items():
      statement = (
        update(Transaction)
        .where(
          Transaction.user_id == user_id,
          Transaction.bank_account_id == bank_account_id,
          Transaction.dedup_hash == dedup_hash,
          or_(Transaction.amount != amount, Transaction.direction != direction),
        )
        .values(amount=amount, direction=direction)
      )
      changed += await self.execute_for_rowcount(statement)
    return changed

  async def payments_without_logo(self, user_id: UUID, *, bank_name: str) -> Sequence[Transaction]:
    """What was paid from the user's accounts at a connected bank and has no merchant's logo yet."""
    accounts = (
      select(BankConnectionAccount.bank_account_id)
      .join(BankConnection, BankConnection.id == BankConnectionAccount.connection_id)
      .where(BankConnection.user_id == user_id, BankConnection.bank_name == bank_name, BankConnectionAccount.bank_account_id.is_not(None))
    )
    return await self.get_all(
      select(Transaction).where(
        Transaction.user_id == user_id,
        Transaction.deleted_at.is_(None),
        Transaction.bank_account_id.in_(accounts),
        Transaction.direction == TransactionDirection.debit,
        Transaction.transfer_id.is_(None),
        Transaction.logo_url.is_(None),
      )
    )

  async def count_to_rename(self, user_id: UUID, *, description: str, name: str, adopt: Sequence[str]) -> int:
    """The user's transactions with this bank text that naming it would change."""
    statement = select(func.count()).where(
      Transaction.user_id == user_id,
      Transaction.deleted_at.is_(None),
      Transaction.description == description,
      _renamable(adopt),
      Transaction.name.is_distinct_from(name),
    )
    return (await self.session.execute(statement)).scalar_one()

  async def descriptions_to_suggest(self, user_id: UUID, *, words: Sequence[str], named: Sequence[str], exclude: str, limit: int) -> list[tuple[str, int]]:
    """Other bank texts that likely belong under the same name: ones already called what this one was called,
    and unnamed ones mentioning any of the words in full. The most frequent first."""
    mentions = [Transaction.description.op("~*")(rf"\m{re.escape(word)}\M") for word in words]
    statement = (
      select(Transaction.description, func.count())
      .where(
        Transaction.user_id == user_id,
        Transaction.deleted_at.is_(None),
        Transaction.description.is_not(None),
        Transaction.description != exclude,
        or_(Transaction.name.in_(named), and_(Transaction.name.is_(None), Transaction.name_cleared.is_(False), or_(false(), *mentions))),
      )
      .group_by(Transaction.description)
      .order_by(func.count().desc(), Transaction.description)
      .limit(limit)
    )
    return [(description, count) for description, count in await self.session.execute(statement)]

  async def name_by_rule(self, rule: TransactionNameRule, *, adopt: Sequence[str]) -> int:
    """Gives the rule's name to every transaction with its bank text, except those the user named something else."""
    statement = (
      update(Transaction)
      .where(
        Transaction.user_id == rule.user_id,
        Transaction.deleted_at.is_(None),
        Transaction.description == rule.description,
        _renamable(adopt),
      )
      .values(name=rule.name, name_rule_id=rule.id)
    )
    return await self.execute_for_rowcount(statement)

  async def clear_names_by_rule(self, rule: TransactionNameRule) -> int:
    """Takes the rule's name off every transaction it named."""
    return await self.execute_for_rowcount(update(Transaction).where(Transaction.name_rule_id == rule.id).values(name=None, name_rule_id=None))

  async def delete_imported(self, bank_account_id: UUID, dedup_hashes: Sequence[str]) -> None:
    """Takes back imported rows the source has since cancelled."""
    if dedup_hashes:
      await self._delete(Transaction.bank_account_id == bank_account_id, Transaction.dedup_hash.in_(dedup_hashes))

  async def move_imported(self, from_account_id: UUID, to_account_id: UUID, *, hash_prefix: str) -> None:
    """Hands a source's imported rows to another account, for a source account linked somewhere new."""
    await self.session.execute(
      update(Transaction)
      .where(Transaction.bank_account_id == from_account_id, Transaction.dedup_hash.startswith(hash_prefix, autoescape=True))
      .values(bank_account_id=to_account_id)
    )

  async def count_by_account(self, user_id: UUID, *, hash_prefix: str) -> dict[UUID, int]:
    """How many of a source's rows each of the user's accounts holds."""
    statement = (
      select(Transaction.bank_account_id, func.count())
      .where(Transaction.user_id == user_id, Transaction.dedup_hash.startswith(hash_prefix, autoescape=True))
      .group_by(Transaction.bank_account_id)
    )
    return dict((await self.session.execute(statement)).all())

  async def count_imported(self, user_id: UUID, dedup_hashes: Sequence[str]) -> dict[UUID, int]:
    """Which of the user's accounts hold the rows with these dedup hashes, and how many each."""
    if not dedup_hashes:
      return {}
    statement = (
      select(Transaction.bank_account_id, func.count())
      .where(Transaction.user_id == user_id, Transaction.dedup_hash.in_(dedup_hashes))
      .group_by(Transaction.bank_account_id)
    )
    return dict((await self.session.execute(statement)).all())

  async def claim_imported(self, user_id: UUID, bank_account_id: UUID, dedup_hashes: Sequence[str]) -> None:
    """Moves the user's rows with these dedup hashes into the account, for a source now linked to it."""
    if dedup_hashes:
      await self.session.execute(
        update(Transaction)
        .where(Transaction.user_id == user_id, Transaction.dedup_hash.in_(dedup_hashes), Transaction.bank_account_id != bank_account_id)
        .values(bank_account_id=bank_account_id)
      )

  async def insert_ignoring_duplicates(self, values: list[dict[str, Any]]) -> int:
    return await self.insert_in_batches(
      values, lambda rows: pg_insert(Transaction).values(rows).on_conflict_do_nothing(index_elements=["user_id", "dedup_hash"])
    )

  async def count_same_description_with_other_category(
    self,
    *,
    user_id: UUID,
    description: str,
    exclude_id: UUID,
    category_id: UUID | None,
  ) -> int:
    """Count the user's other transactions with the same description but a different category.

    With category_id=None, counts transactions that still have a category set.
    """
    statement = (
      select(func.count())
      .select_from(Transaction)
      .where(
        Transaction.user_id == user_id,
        Transaction.description == description,
        Transaction.id != exclude_id,
      )
    )
    if category_id:
      statement = statement.where(or_(Transaction.category_id != category_id, Transaction.category_id.is_(None)))
    else:
      statement = statement.where(Transaction.category_id.is_not(None))
    result = await self.session.execute(statement)
    return result.scalar() or 0

  async def set_category_for_ids(self, *, user_id: UUID, ids: Sequence[UUID], category_id: UUID | None) -> int:
    statement = update(Transaction).where(Transaction.id.in_(ids), Transaction.user_id == user_id).values(category_id=category_id, category_rule_id=None)
    return await self.execute_for_rowcount(statement)

  async def set_category_for_description(self, *, user_id: UUID, description: str, category_id: UUID | None) -> int:
    statement = (
      update(Transaction).where(Transaction.description == description, Transaction.user_id == user_id).values(category_id=category_id, category_rule_id=None)
    )
    return await self.execute_for_rowcount(statement)

  async def newest_date_for_bank_account(self, bank_account_id: UUID) -> date | None:
    return (await self.session.execute(select(func.max(Transaction.transaction_date)).where(Transaction.bank_account_id == bank_account_id))).scalar_one()

  async def amounts_on_date(self, bank_account_id: UUID, day: date, *, excluding_hash_prefix: str) -> list[tuple[int, TransactionDirection]]:
    """(amount, direction) of the account's transactions on `day`, leaving out those whose dedup hash has the prefix."""
    statement = select(Transaction.amount, Transaction.direction).where(
      Transaction.bank_account_id == bank_account_id,
      Transaction.transaction_date == day,
      Transaction.dedup_hash.not_like(f"{excluding_hash_prefix}%"),
    )
    return [(row.amount, row.direction) for row in await self.session.execute(statement)]

  async def delete_for_bank_account(self, bank_account_id: UUID) -> None:
    await self._delete(Transaction.bank_account_id == bank_account_id)

  async def net_balances_by_account(self, account_ids: Sequence[UUID]) -> dict[UUID, int]:
    """Net transaction sum (credits minus debits) per bank account."""
    if not account_ids:
      return {}
    statement = (
      select(
        Transaction.bank_account_id,
        func.sum(
          case(
            (Transaction.direction == TransactionDirection.credit, Transaction.amount),
            else_=-Transaction.amount,
          )
        ).label("net"),
      )
      .where(Transaction.bank_account_id.in_(account_ids))
      .group_by(Transaction.bank_account_id)
    )
    result = await self.session.execute(statement)
    return {row.bank_account_id: int(row.net) for row in result}

  async def delete_by_ids(self, *, user_id: UUID, ids: Sequence[UUID]) -> int:
    return await self._delete(Transaction.id.in_(ids), Transaction.user_id == user_id)

  async def _delete(self, *where: ColumnElement[bool]) -> int:
    """Deletes the matching transactions; the other side of a transfer pair they were in counts on its own again."""
    deleted = (await self.session.execute(delete(Transaction).where(*where).returning(Transaction.transfer_id))).scalars().all()
    if pairs := {transfer_id for transfer_id in deleted if transfer_id is not None}:
      await self.session.execute(update(Transaction).where(Transaction.transfer_id.in_(pairs)).values(transfer_id=None))
    return len(deleted)

  async def spending_by_category(self, *, user_id: UUID, year: int, month: int) -> Sequence[Row]:
    statement = (
      select(
        Transaction.category_id,
        Category.name,
        Category.color,
        func.sum(Transaction.amount).label("total"),
      )
      .join(Category, (Transaction.category_id == Category.id) & (Category.user_id == Transaction.user_id))
      .where(
        Transaction.user_id == user_id,
        Transaction.direction == "debit",
        extract("year", Transaction.transaction_date) == year,
        extract("month", Transaction.transaction_date) == month,
      )
      .group_by(Transaction.category_id, Category.name, Category.color)
      .order_by(func.sum(Transaction.amount).desc())
    )
    result = await self.session.execute(_counted_in_reports(statement))
    return result.all()

  async def monthly_flow_totals(self, *, user_id: UUID, start: date) -> Sequence[Row]:
    statement = (
      select(
        extract("year", Transaction.transaction_date).label("yr"),
        extract("month", Transaction.transaction_date).label("mo"),
        Transaction.direction,
        func.sum(Transaction.amount).label("total"),
      )
      .outerjoin(Category, (Transaction.category_id == Category.id) & (Category.user_id == Transaction.user_id))
      .where(Transaction.user_id == user_id)
      .where(Transaction.transaction_date >= start)
      .group_by("yr", "mo", Transaction.direction)
      .order_by("yr", "mo")
    )
    result = await self.session.execute(_counted_in_reports(statement))
    return result.all()


class BankProfileRepository(RepositoryBase[BankProfile], RepositoryIDMixin[BankProfile, UUID]):
  model = BankProfile

  async def get_by_bank_name(self, bank_name: str) -> BankProfile | None:
    statement = select(BankProfile).where(BankProfile.bank_name == bank_name)
    return await self.get_one_or_none(statement)


class TransactionNameRuleRepository(RepositoryBase[TransactionNameRule], RepositoryIDMixin[TransactionNameRule, UUID]):
  model = TransactionNameRule

  async def by_description(self, user_id: UUID) -> dict[str, TransactionNameRule]:
    rules = await self.get_all(self.get_base_statement().where(TransactionNameRule.user_id == user_id))
    return {rule.description: rule for rule in rules}

  async def get_for_description(self, user_id: UUID, description: str) -> TransactionNameRule | None:
    return await self.get_one_or_none(self.get_base_statement().where(TransactionNameRule.user_id == user_id, TransactionNameRule.description == description))
