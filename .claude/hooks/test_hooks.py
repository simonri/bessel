#!/usr/bin/env python3
"""Runs the hooks as Claude Code does. `python3 .claude/hooks/test_hooks.py`"""

import json
import os
import subprocess
import tempfile
import unittest
from pathlib import Path

HOOKS = Path(__file__).parent


def git(directory: Path, *args: str) -> None:
  identity = ["-c", "user.name=Test", "-c", "user.email=test@example.com"]
  subprocess.run(["git", "-C", str(directory), *identity, *args], check=True, capture_output=True)


class Repo(unittest.TestCase):
  def setUp(self) -> None:
    folder = tempfile.TemporaryDirectory()
    self.addCleanup(folder.cleanup)
    self.root = Path(folder.name).resolve()
    self.shared, self.worktree, self.other = (self.root / name for name in ("shared", "worktree", "other"))
    for repo in (self.shared, self.other):
      repo.mkdir()
      git(repo, "init", "-b", "master")
      (repo / "file.txt").write_text("x")
      git(repo, "add", "file.txt")
      git(repo, "commit", "-m", "first")
    git(self.shared, "branch", "feature")
    git(self.shared, "worktree", "add", str(self.worktree), "feature")

  def run_hook(self, name: str, event: dict[str, object]) -> subprocess.CompletedProcess[str]:
    env = os.environ | {"CLAUDE_PROJECT_DIR": str(self.shared)}
    return subprocess.run(["python3", str(HOOKS / name)], input=json.dumps(event), capture_output=True, text=True, env=env, check=False)


class TestGuard(Repo):
  def refused(self, command: str, cwd: Path | None = None) -> bool:
    result = self.run_hook("guard_git.py", {"tool_input": {"command": command}, "cwd": str(cwd or self.shared)})
    self.assertIn(result.returncode, (0, 2), result.stderr)
    self.assertEqual(result.returncode == 2, bool(result.stderr))
    return result.returncode == 2

  def test_refused_in_the_shared_checkout_only(self) -> None:
    for command in (
      "git add -A",
      "git add .",
      "git add --all",
      "git add -u",
      "git commit -am 'x'",
      "git commit -a -m x",
      "git commit --all",
      "git reset --hard",
      "git reset --hard origin/master",
      "git clean -fd",
      "git checkout .",
      "git checkout -- .",
      "git checkout -b new",
      "git checkout feature",
      "git switch feature",
      "git switch -c new",
      "git restore .",
      "ls && git add -A && echo done",
      "true\ngit add -A",
      "bash -c 'git add -A'",
      "bash -lc \"cd . && git reset --hard\"",
      "FOO=1 timeout 10 git add -A",
      "(git add -A)",
      "bash <<'EOF'\ngit add -A\nEOF",
    ):
      with self.subTest(command):
        self.assertTrue(self.refused(command))
        self.assertFalse(self.refused(command, self.worktree))
        self.assertFalse(self.refused(command, self.other))

  def test_the_directory_is_followed(self) -> None:
    self.assertTrue(self.refused(f"cd {self.shared} && git add -A", self.other))
    self.assertTrue(self.refused(f"git -C {self.shared} add -A", self.other))
    self.assertFalse(self.refused(f"cd {self.other} && git add -A"))
    self.assertFalse(self.refused(f"git -C {self.other} reset --hard"))

  def test_everyday_git_goes_through(self) -> None:
    for command in (
      "git status --short",
      "git add file.txt src/api",
      "git add -p file.txt",
      "git add -u -- file.txt src",
      "git commit -m 'Add -A to the docs'",
      "git commit -qm 'a message'",
      "git commit -ma",
      "git commit --amend --no-edit",
      "git reset file.txt",
      "git checkout -- file.txt",
      "git checkout file.txt",
      "git checkout feature -- file.txt",
      "git restore --staged .",
      "git clean -nd",
      "git worktree add ../x -b y",
      "git stash push -u -m mine",
      "git stash apply abc",
      "git push origin master",
      "echo 'git add -A'",
      "git commit -F - <<'EOF'\nNever run\ngit add -A\nEOF",
      "git commit -m \"$(cat <<'EOF'\nDon't\ngit reset --hard\nEOF\n)\"",
      "git commit -m 'first line\ngit add -A is refused'",
      "# don't\ngit log",
      "cat > x.sh <<'EOF'\ngit reset --hard\nEOF",
      "scripts/land.sh",
    ):
      with self.subTest(command):
        self.assertFalse(self.refused(command))

  def test_stash_and_force_push_everywhere(self) -> None:
    for command in ("git stash", "git stash pop", "git push -f", "git push --force-with-lease origin x", "git push origin +master"):
      with self.subTest(command):
        self.assertTrue(self.refused(command))
        self.assertTrue(self.refused(command, self.other))

  def test_production_is_left_alone(self) -> None:
    for command in (
      "docker stop bessel-home-api-1",
      "docker rm -f bessel-home-postgres-1",
      "docker container restart bessel-home-api-1",
      "docker volume rm bessel-home_postgres",
      "docker compose -p bessel-home down",
      "docker compose -f deploy/home/compose.yml restart api",
      "cd deploy/home && docker compose down -v",
      "docker-compose -p bessel-home stop",
      "docker system prune -af",
      "docker volume prune -f",
      "docker image prune -a",
      "docker stop $(docker ps -q)",
      "sudo systemctl restart docker",
      "rm -rf ~/.config/bessel/home",
      "ssh_like=1 bash -c 'docker stop bessel-home-api-1'",
    ):
      with self.subTest(command):
        self.assertTrue(self.refused(command, self.other))

  def test_everyday_docker_goes_through(self) -> None:
    for command in (
      "docker ps --filter name=bessel-home",
      "docker logs bessel-home-api-1 | grep stop",
      "docker exec bessel-home-postgres-1 pg_dump x",
      "docker compose up -d",
      "docker compose down",
      "docker compose -p bessel-home ps",
      "docker stop some-test",
      "docker run --rm swift:6.1 swiftc -parse x",
      "docker image prune -f",
      "systemctl --user restart metron-monitor",
      "deploy/home/install.sh",
    ):
      with self.subTest(command):
        self.assertFalse(self.refused(command, self.other))


class TestStop(Repo):
  def stop(self) -> dict[str, str]:
    result = self.run_hook("stop_check.py", {"cwd": str(self.shared), "session_id": "s"})
    self.assertEqual(result.returncode, 0, result.stderr)
    return json.loads(result.stdout) if result.stdout else {}

  def check_script(self, body: str) -> None:
    script = self.shared / "scripts" / "check.sh"
    script.parent.mkdir(exist_ok=True)
    script.write_text(f"#!/bin/sh\n{body}\n")
    script.chmod(0o755)

  def test_blocks_with_what_failed_and_gives_up_in_the_open(self) -> None:
    self.check_script("echo can\\'t open No such file >&2; exit 1")
    for _ in range(3):
      answer = self.stop()
      self.assertEqual(answer["decision"], "block")
      self.assertIn("No such file", answer["reason"])
    answer = self.stop()
    self.assertNotIn("decision", answer)
    self.assertIn("still fails", answer["systemMessage"])

  def test_says_nothing_when_it_passes(self) -> None:
    self.check_script("exit 0")
    self.assertEqual(self.stop(), {})


if __name__ == "__main__":
  unittest.main()
