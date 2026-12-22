"""Prompts: ready-made conversations the user can start from Claude's prompt menu."""

from collections.abc import Callable
from dataclasses import dataclass
from textwrap import dedent
from typing import Any


@dataclass(frozen=True)
class PromptSpec:
  fn: Callable[..., Any]
  name: str
  title: str
  description: str


def daily_plan() -> str:
  return dedent("""\
    Help me with today in Bessel.

    1. Call get_focus, get_task_overview and get_calendar_events for today.
    2. Name the one thing that matters most today and why, and write its first step so it takes about five minutes. \
If today's focus is no longer the right one, change it with set_focus.
    3. Tell me what's fixed in my calendar, and what has a real consequence if it slips this week. Leave the rest out.
    4. For anything that has been lying for long, suggest letting it go, with the reason, or do the first part for me.
    5. Do what I agree to with update_tasks.""")


def weekly_review() -> str:
  return dedent("""\
    Look back at my week in Bessel.

    1. Call get_timeline for the last 7 days and get_focus. Tell me in a few lines what the week was about, what moved \
and what got stuck. No scores.
    2. Call review_memory. If a decision is due to look back at, ask me how it turned out and save the outcome.
    3. Call get_task_overview and get_calendar_events for next week. Say what has a real consequence next week.
    4. For each task that has slipped, suggest one of: a smaller first step, a new day, or letting it go.
    5. Call get_finances_overview and search_transactions for the last 7 days. Mention only what needs something from \
me, or that I'm paying for without using.
    6. Ask me which suggestions to apply, then apply them.""")


PROMPTS: list[PromptSpec] = [
  PromptSpec(daily_plan, "daily-plan", "Plan my day", "Plan today from your tasks and calendar."),
  PromptSpec(weekly_review, "weekly-review", "Weekly review", "Review what you finished this week and replan what slipped."),
]
