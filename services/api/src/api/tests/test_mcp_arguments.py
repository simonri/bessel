import json
from typing import Any

import pytest
from api.tests.fixtures.mcp import ConnectFixture, mcp_call, mcp_call_error

STOCKHOLM = {"timezone": "Europe/Stockholm"}


async def _titles(connect: ConnectFixture) -> list[str]:
  return [t["title"] for t in (await mcp_call(connect, "find_tasks", STOCKHOLM))["tasks"]]


class TestUnknownArguments:
  @pytest.mark.asyncio
  @pytest.mark.parametrize("as_text", [False, True])
  async def test_a_misspelled_field_changes_nothing_and_names_the_right_one(self, connect: ConnectFixture, as_text: bool) -> None:
    await mcp_call(connect, "add_tasks", {"tasks": [{"title": "Renew passport"}], **STOCKHOLM})
    [task] = (await mcp_call(connect, "find_tasks", STOCKHOLM))["tasks"]
    changes: Any = [{"task_id": task["id"], "title": "Changed", "due_date": "2026-05-01"}]

    message = await mcp_call_error(connect, "update_tasks", {"changes": json.dumps(changes) if as_text else changes})

    assert message.startswith("Nothing was done. Unknown argument 'due_date' in changes[0] (did you mean 'due'?). It takes: task_id, title,")
    assert await _titles(connect) == ["Renew passport"]

  @pytest.mark.asyncio
  async def test_beside_the_known_ones(self, connect: ConnectFixture) -> None:
    message = await mcp_call_error(connect, "add_tasks", {"tasks": [{"title": "Renew passport"}], "bogus": 1})

    assert message == "Nothing was done. Unknown argument 'bogus'. It takes: tasks, timezone."
    assert await _titles(connect) == []

  @pytest.mark.asyncio
  async def test_inside_an_optional_object_of_a_later_item(self, connect: ConnectFixture) -> None:
    tasks = [{"title": "Milk"}, {"title": "Plants", "repeat": {"every": "week", "times": 3}}]

    message = await mcp_call_error(connect, "add_tasks", {"tasks": tasks})

    assert "Unknown argument 'times' in tasks[1].repeat." in message
    assert await _titles(connect) == []

  @pytest.mark.asyncio
  async def test_a_tool_that_takes_nothing_says_so(self, connect: ConnectFixture) -> None:
    assert await mcp_call_error(connect, "list_mail_folders", {"folder": "INBOX"}) == "Nothing was done. Unknown argument 'folder'. It takes: nothing."
