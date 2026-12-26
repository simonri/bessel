from datetime import date

from pydantic import Field

from api.common.schemas import Schema


class NewVisit(Schema):
  page: str = Field(max_length=40, pattern=r"^[a-zA-Z][a-zA-Z0-9_-]*$")


class PageUse(Schema):
  page: str
  last_day: date
  days: int = Field(description="Days it was opened on, of the last 60.")
  visits: int = Field(description="Times it was opened in the last 60 days.")


class PageUseResponse(Schema):
  counted_since: date | None = Field(description="Nothing is known before this day. Null when nothing is counted yet.")
  pages: list[PageUse] = Field(description="Most days first. A page that isn't here hasn't been opened since `counted_since`.")
