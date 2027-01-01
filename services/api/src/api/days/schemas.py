from enum import StrEnum

from pydantic import Field

from api.common.schemas import Schema


class DayPeriodKind(StrEnum):
  sleep = "sleep"
  workout = "workout"
  call = "call"
  computer = "computer"


class DayPeriod(Schema):
  start_ts: int = Field(description="Unix epoch seconds.")
  end_ts: int = Field(description="Unix epoch seconds, exclusive.")
  kind: DayPeriodKind


class DayPeriodsResponse(Schema):
  periods: list[DayPeriod] = Field(
    description="What was going on and when, in order and never two at once. Time that nothing is known about is left out, rather than guessed."
  )
