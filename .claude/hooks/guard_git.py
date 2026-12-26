#!/usr/bin/env python3
"""PreToolUse hook on shell commands: refuses the ones that hurt other sessions or production.

- `git stash` / `git stash pop`: the stash is shared by every worktree, so a pop can take another session's
  changes. `git stash push -m <tag>` and `git stash apply <sha>` stay allowed.
- Force pushes: what was pushed is never rewritten; merge origin/master in instead.
- In the checkout the sessions share: staging everything, throwing changes away and switching branches.
- Stopping, removing or pruning what production runs on (the `bessel-home` containers), and restarting Docker.

It stops slips, not someone set on getting around it.
"""

import json
import os
import re
import shlex
import subprocess
import sys
from pathlib import Path

SHELLS = {"bash", "sh", "zsh", "dash"}
PREFIXES = {"sudo", "env", "time", "timeout", "nohup", "nice", "command", "exec", "then", "do", "else", "{", "!"}
HEREDOC = re.compile(r"<<-?\s*(['\"]?)(\w+)\1([^\n]*)\n(.*?)\n[ \t]*\2(?=[ \t]*(?:\n|\)|\"|$))", re.S)
SHELL_HEREDOC = re.compile(rf"(?:^|[\s;|&(/])(?:{'|'.join(SHELLS)})(?:\s+-\S+)*\s*$")
SHARED = "Other sessions work in this checkout. "
PRODUCTION = "Production runs in the bessel-home containers on this computer. If the user asked for this, have them run it themselves with `! <command>`."


def without_heredocs(command: str) -> str:
  """Text fed to a command is data, unless a shell reads it."""

  def replace(match: re.Match[str]) -> str:
    line = command[command.rfind("\n", 0, match.start()) + 1 : match.start()]
    body = match[4] if SHELL_HEREDOC.search(line) else ""
    return f"{match[3]}\n{body}"

  return HEREDOC.sub(replace, command)


def segments(command: str) -> list[list[str]]:
  """The simple commands in a line of shell, each as its words."""
  text = re.sub(r"(?m)^\s*#.*$", "", without_heredocs(command)).replace("\\\n", " ")
  lexer = shlex.shlex(text, posix=True, punctuation_chars=";|&()\n")
  lexer.whitespace = " \t\r"
  lexer.whitespace_split = True
  lexer.commenters = ""
  try:
    words = list(lexer)
  except ValueError:
    return [part.split() for part in re.split(r"&&|\|\||[;|\n]", text)]
  found: list[list[str]] = [[]]
  for word in words:
    if word and not word.strip(";|&()\n"):
      found.append([])
    else:
      found[-1].append(word)
  return found


def without_prefixes(words: list[str]) -> list[str]:
  while words:
    if re.fullmatch(r"\w+=.*", words[0], re.S):
      words = words[1:]
    elif words[0] in PREFIXES:
      words = words[1:]
      while words and re.fullmatch(r"-.*|\d+(\.\d+)?[smhd]?", words[0]):
        words = words[1:]
    else:
      break
  return words


def short_flag(args: list[str], letter: str) -> bool:
  return any(re.fullmatch(r"-[A-Za-z]+", arg) and letter in arg for arg in args)


def git(directory: Path, *args: str) -> str | None:
  result = subprocess.run(["git", "-C", str(directory), *args], capture_output=True, text=True, check=False)
  return result.stdout.strip() if result.returncode == 0 else None


def is_shared_checkout(directory: Path) -> bool:
  """The project's own checkout, not one of its worktrees or another repository."""
  shared = Path(os.environ.get("CLAUDE_PROJECT_DIR") or Path(__file__).parents[2])
  top = git(directory, "rev-parse", "--show-toplevel")
  main = git(shared, "rev-parse", "--path-format=absolute", "--git-common-dir")
  return top is not None and main is not None and Path(top) == Path(main).parent


def is_branch(directory: Path, name: str) -> bool:
  if name == "-":
    return True
  return any(git(directory, "rev-parse", "--verify", "--quiet", f"refs/{kind}/{name}") for kind in ("heads", "remotes", "remotes/origin", "tags"))


def shared_refusal(command: str, rest: list[str], directory: Path) -> str | None:
  options = rest[: rest.index("--")] if "--" in rest else rest
  paths = [arg for arg in rest if not arg.startswith("-")]
  everything = any(path in (".", "./", ":/", "*") for path in paths)
  whole = {"--all", "--update"} & set(options) or short_flag(options, "A") or short_flag(options, "u")
  if command == "add" and (everything or (whole and not paths)):
    return SHARED + "Stage the files you changed by name."
  if command == "commit":
    # What follows -m is the message, also when written together with other flags.
    flags = [re.split(r"[mFCct]", arg)[0] for arg in options if re.match(r"-[A-Za-z]", arg)]
    if "--all" in options or any("a" in flag for flag in flags):
      return SHARED + "Stage the files you changed by name, then commit without -a."
  if command == "reset" and {"--hard", "--merge", "--keep"} & set(options):
    return SHARED + "A reset throws their uncommitted changes away. Undo your own files by name, or revert the commit."
  if command == "clean" and not (short_flag(options, "n") or "--dry-run" in options):
    return SHARED + "Delete your own files by name."
  if command == "restore" and everything and not ("--staged" in options and "--worktree" not in options):
    return SHARED + "Restore your own files by name."
  if command == "checkout":
    if everything:
      return SHARED + "Restore your own files by name."
    creates = short_flag(options, "b") or short_flag(options, "B") or {"--orphan", "--detach", "--track"} & set(options)
    if creates or ("--" not in rest and len(paths) == 1 and is_branch(directory, paths[0])):
      return SHARED + "Stay on its branch; use `git worktree add` if you need another."
  if command == "switch":
    return SHARED + "Stay on its branch; use `git worktree add` if you need another."
  return None


def git_refusal(args: list[str], directory: Path) -> str | None:
  # Skip global options such as -C <dir> and -c <key=value>.
  while args and args[0].startswith("-"):
    if args[0] == "-C" and len(args) > 1:
      directory = directory / os.path.expanduser(args[1])
    args = args[2:] if args[0] in ("-C", "-c") else args[1:]
  if not args:
    return None
  command, rest = args[0], args[1:]
  if command == "stash" and (not rest or rest[0] == "pop"):
    return "The stash is shared by every worktree. Use a WIP commit, or `git stash push -u -m <tag>` and `git stash apply <sha>`."
  if command == "push":
    refs = [a for a in rest if not a.startswith("-")][1:]
    if any(a == "-f" or a.startswith("--force") for a in rest) or any(ref.startswith("+") for ref in refs):
      return "Force pushes are off. Merge origin/master in, then push normally."
  if command in ("add", "commit", "reset", "clean", "restore", "checkout", "switch") and is_shared_checkout(directory):
    return shared_refusal(command, rest, directory)
  return None


def docker_refusal(args: list[str], directory: Path, whole: str) -> str | None:
  words = [arg for arg in args if not arg.startswith("-")]
  if not words:
    return None
  if "compose" in words[:1] or args[0] == "compose":
    home = "bessel-home" in whole or "deploy/home" in whole or str(directory).endswith("deploy/home")
    return PRODUCTION if home and {"down", "stop", "rm", "kill", "restart", "pause"} & set(words) else None
  if "prune" in words[:2] and words[0] in ("system", "volume", "container", "network"):
    return "Pruning can take production's data with it. " + PRODUCTION
  if words[:2] == ["image", "prune"] and ("--all" in args or short_flag(args, "a")):
    return "This removes images production goes back to. " + PRODUCTION
  verbs = {"stop", "rm", "kill", "restart", "pause", "update", "rename", "remove"}
  if verbs & set(words[:2]):
    if any("bessel-home" in word for word in words):
      return PRODUCTION
    if words[0] not in ("image",) and any(word.startswith(("$", "`")) for word in words):
      return "Name the containers: a list worked out by the shell can hold production's. " + PRODUCTION
  return None


def refusal(command: str, directory: Path) -> str | None:
  for segment in segments(command):
    words = without_prefixes(segment)
    if not words:
      continue
    name, args = os.path.basename(words[0]), words[1:]
    reason = None
    if name == "cd" and args:
      directory = directory / os.path.expanduser(args[-1])
    elif name in SHELLS:
      script = next((i for i, arg in enumerate(args) if re.fullmatch(r"-[a-z]*c", arg)), None)
      if script is not None and script + 1 < len(args):
        reason = refusal(args[script + 1], directory)
    elif name == "eval":
      reason = refusal(" ".join(args), directory)
    elif name == "git":
      reason = git_refusal(args, directory)
    elif name == "docker":
      reason = docker_refusal(args, directory, command)
    elif name == "docker-compose":
      reason = docker_refusal(["compose", *args], directory, command)
    elif name in ("systemctl", "service") and {"stop", "restart", "disable", "kill"} & set(args) and any(re.match(r"docker(\.|$)", a) for a in args):
      reason = "Restarting Docker takes production down. " + PRODUCTION
    elif name in ("rm", "shred", "truncate") and any(".config/bessel/home" in arg for arg in args):
      reason = "These are production's settings and keys. " + PRODUCTION
    if reason:
      return reason
  return None


def main() -> int:
  event = json.load(sys.stdin)
  command = event.get("tool_input", {}).get("command") or ""
  reason = refusal(command, Path(event.get("cwd") or "."))
  if reason:
    print(reason, file=sys.stderr)
    return 2
  return 0


if __name__ == "__main__":
  sys.exit(main())
