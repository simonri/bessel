from typing import Any
from uuid import UUID

from sqlalchemy import Column, ForeignKey, Index, String, Table, Uuid, text
from sqlalchemy.dialects.postgresql import ARRAY, JSONB
from sqlalchemy.orm import Mapped, mapped_column

from api.models.base import Model, RecordModel

memory_fact_people = Table(
  "memory_fact_people",
  Model.metadata,
  Column("fact_id", Uuid, ForeignKey("memory_facts.id", ondelete="CASCADE"), primary_key=True),
  Column("person_id", Uuid, ForeignKey("memory_people.id", ondelete="CASCADE"), primary_key=True, index=True),
)

memory_event_people = Table(
  "memory_event_people",
  Model.metadata,
  Column("event_id", Uuid, ForeignKey("memory_events.id", ondelete="CASCADE"), primary_key=True),
  Column("person_id", Uuid, ForeignKey("memory_people.id", ondelete="CASCADE"), primary_key=True, index=True),
)


class MemoryPerson(RecordModel):
  """Someone in the user's life, whether or not they are in the address book. What is known about them are the facts
  and events linked here."""

  __tablename__ = "memory_people"

  user_id: Mapped[UUID] = mapped_column(Uuid, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
  name: Mapped[str] = mapped_column(String(200), nullable=False)
  # What else the user calls them, e.g. "mamma".
  aliases: Mapped[list[str]] = mapped_column(ARRAY(String(200)), nullable=False, default=list, server_default=text("'{}'"))
  # Who they are to the user, in a few words.
  relation: Mapped[str | None] = mapped_column(String(300), nullable=True)
  # "1992-05-03", or "--05-03" when the year isn't known.
  birthday: Mapped[str | None] = mapped_column(String(10), nullable=True)
  lives_in: Mapped[str | None] = mapped_column(String(200), nullable=True)
  # [{"platform": "Instagram", "handle": "anna", "url": null, "note": "private account"}]
  socials: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, nullable=False, default=list, server_default=text("'[]'::jsonb"))
  contact_id: Mapped[UUID | None] = mapped_column(Uuid, ForeignKey("contacts.id", ondelete="SET NULL"), nullable=True, index=True)

  __table_args__ = (Index("ix_memory_people_user_name", "user_id", text("lower(name)"), unique=True, postgresql_where=text("deleted_at IS NULL")),)
