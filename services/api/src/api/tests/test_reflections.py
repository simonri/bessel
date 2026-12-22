from datetime import UTC, datetime, timedelta

import pytest
from api.models.goal import Reflection
from api.models.user import User
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession


class TestAnswering:
  @pytest.mark.asyncio
  @pytest.mark.keep_session_state
  async def test_list_answer_and_turn_on(self, client: AsyncClient, session: AsyncSession, user: User) -> None:
    session.add(
      Reflection(user_id=user.id, question="What are you avoiding?", asked_at=datetime.now(UTC) - timedelta(hours=1), context={"hours": 2, "apps": []})
    )
    await session.flush()

    [open_question] = (await client.get("/v1/goals/reflections", params={"unanswered": True})).json()
    answered = (await client.put(f"/v1/goals/reflections/{open_question['id']}", json={"answer": " The tax return "})).json()
    assert (answered["answer"], answered["answered_at"] is not None) == ("The tax return", True)
    assert (await client.get("/v1/goals/reflections", params={"unanswered": True})).json() == []

    assert (await client.put("/v1/goals/plan", json={"questions_per_day": 3})).json()["questions_per_day"] == 3
    assert (await client.put("/v1/goals/plan", json={"questions_per_day": 9})).status_code == 422
