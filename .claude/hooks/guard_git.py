#!/usr/bin/env python3
"""PreToolUse hook on Bash: refuses the git commands that hurt other sessions.

- `git stash` / `git stash pop`: the stash is shared by every worktree, so a pop can take another session's
  changes. `git stash push -m <tag>` and `git stash apply <sha>` stay allowed.
- Force pushes: what was pushed is never rewritten; merge origin/master in instead.
"""

import json
import re
import shlex
import sys

def git_args(segment: str) -> list[str] | None:
  try:
    words = shlex.split(segment)
  except ValueError:
    words = segment.split()
  while words and re.fullmatch(r"\w+=.*", words[0]):
    words = words[1:]
  if not words or words[0] != "git":
    return None
  args = words[1:]
  # Skip global options such as -C <dir> and -c <key=value>.
  while args and args[0].startswith("-"):
    args = args[2:] if args[0] in ("-C", "-c") else args[1:]
  return args


def refusal(args: list[str]) -> str | None:
  if not args:
    return None
  command, rest = args[0], args[1:]
  if command == "stash" and (not rest or rest[0] == "pop"):
    return "The stash is shared by every worktree. Use a WIP commit, or `git stash push -u -m <tag>` and `git stash apply <sha>`."
  if command == "push":
    refs = [a for a in rest if not a.startswith("-")][1:]
    if any(a == "-f" or a.startswith("--force") for a in rest) or any(ref.startswith("+") for ref in refs):
      return "Force pushes are off. Merge origin/master in, then push normally."
  return None


def main() -> int:
  event = json.load(sys.stdin)
  command = event.get("tool_input", {}).get("command", "")
  for segment in re.split(r"&&|\|\||[;|\n]", command):
    args = git_args(segment)
    reason = refusal(args) if args is not None else None
    if reason:
      print(reason, file=sys.stderr)
      return 2
  return 0


if __name__ == "__main__":
  sys.exit(main())
