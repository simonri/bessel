#!/usr/bin/env python3
"""Keeps the Bessel app on the iPhone current, from a Mac that has Xcode.

launchd runs it every half hour (com.simonri.bessel.ios.plist). It pulls
master, and builds and installs the app when its code has changed or its 7-day
signature is running out. It works in a checkout of its own, so a branch or
unsaved work in the usual one never gets in the way. How it went is in
status.json, which the desktop app reads over SSH.

  keep_current.py install   set it up, from a checkout with Config/ filled in
  keep_current.py           what launchd runs

Runs on the Python that comes with Xcode (3.9).
"""

import json
import os
import plistlib
import re
import shutil
import subprocess
import sys
import tempfile
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Optional

LABEL = "com.simonri.bessel.ios"
RETIRED_LABEL = "com.simonri.bessel.refresh"
REPO = "https://github.com/simonri/bessel.git"
BASE = Path.home() / ".local/share/bessel/ios"
SOURCE = BASE / "source"
APP = SOURCE / "apps/ios"
STATUS = BASE / "status.json"
ASKED = BASE / "update-now"
AGENT = Path.home() / "Library/LaunchAgents" / f"{LABEL}.plist"
PROFILES = Path.home() / "Library/Developer/Xcode/UserData/Provisioning Profiles"
EMBEDDED = APP / "build/Build/Products/Release-iphoneos/Bessel.app/embedded.mobileprovision"

# What ends up in the app; the scripts beside it don't.
APP_PATHS = ["apps/ios/Bessel", "apps/ios/Config", "apps/ios/project.yml"]
RENEW_BEFORE = timedelta(days=3)
RETRY_AFTER = timedelta(hours=6)
# launchd starts the next round after half an hour, which is a long time to keep a phone unlocked.
UNLOCK_TRIES, UNLOCK_WAIT_SECONDS = 25, 60

ENV = {
  **os.environ,
  "PATH": f"/opt/homebrew/bin:/usr/local/bin:{os.environ.get('PATH', '/usr/bin:/bin:/usr/sbin:/sbin')}",
  "LANG": "en_US.UTF-8",
  "LC_ALL": "en_US.UTF-8",
}


def run(*args: Any, cwd: Optional[Path] = None) -> str:
  done = subprocess.run([str(a) for a in args], cwd=cwd, env=ENV, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, errors="replace")
  if done.returncode:
    raise RuntimeError(done.stdout)
  return done.stdout.strip()


def moment(text: Optional[str]) -> Optional[datetime]:
  return datetime.fromisoformat(text) if text else None


def is_due(status: dict, commit: str, now: datetime, asked: bool) -> bool:
  """Whether to build `commit`: it's new, the signature is running out, or someone asked."""
  if asked:
    return True
  expires = moment(status.get("expires_at"))
  if status.get("commit") == commit and expires and expires - now > RENEW_BEFORE:
    return False
  failed = moment(status.get("failed_at"))
  return not (failed and status.get("failed_commit") == commit and now - failed < RETRY_AFTER)


def paired_phone(devices: dict) -> Optional[str]:
  """The name of an iPhone that can be reached now, by cable or on the same network."""
  for device in devices["result"]["devices"]:
    if (
      device["hardwareProperties"].get("deviceType") == "iPhone"
      and device["connectionProperties"].get("pairingState") == "paired"
      and device["connectionProperties"].get("tunnelState") != "unavailable"
    ):
      return device["deviceProperties"]["name"]
  return None


def reason(output: str) -> str:
  """The line that says what went wrong, out of everything a build prints."""
  lines = [line.strip() for line in output.splitlines() if line.strip()]
  errors = [line for line in lines if "error:" in line.lower()]
  line = (errors or lines or ["Nothing was said"])[0 if errors else -1]
  return line.split("error:", 1)[-1].strip()[:300]


def is_locked(output: str) -> bool:
  return re.search(r"device is locked|DeviceLocked|device (was|is) not[^.]* unlocked", output, re.IGNORECASE) is not None


def notify(message: str) -> None:
  subprocess.run(["osascript", "-e", f"display notification {json.dumps(message, ensure_ascii=False)} with title \"Bessel\""], stderr=subprocess.DEVNULL)


def install_when_unlocked(status: dict) -> bool:
  """Whether it got installed. iOS takes nothing while the phone is locked, at least until its first install since a restart."""
  for left in reversed(range(UNLOCK_TRIES)):
    try:
      print(run(APP / "scripts/deploy.sh", "install"))
      return True
    except RuntimeError as error:
      if not is_locked(str(error)):
        raise
    write_status(status, state="locked")
    if left:
      time.sleep(UNLOCK_WAIT_SECONDS)
  return False


def profile(path: Path) -> dict:
  return plistlib.loads(subprocess.run(["security", "cms", "-D", "-i", str(path)], check=True, capture_output=True).stdout)


def set_aside_old_profiles(now: datetime) -> None:
  """Xcode reuses a signature for as long as it lasts, however short that is, so one running out is removed to get a new one."""
  for path in PROFILES.glob("*.mobileprovision"):
    found = profile(path)
    ours = "com.simonri.bessel" in found.get("Name", "")
    if ours and found["ExpirationDate"].replace(tzinfo=timezone.utc) - now < RENEW_BEFORE + timedelta(days=1):
      path.unlink()


def read_status() -> dict:
  try:
    return json.loads(STATUS.read_text())
  except (OSError, ValueError):
    return {}


def write_status(status: dict, **changes: Any) -> dict:
  status = {**status, **changes, "checked_at": datetime.now(timezone.utc).isoformat()}
  fresh = STATUS.with_suffix(".new")
  fresh.write_text(json.dumps(status))
  fresh.replace(STATUS)
  return status


def pull() -> None:
  run("git", "fetch", "--quiet", "--tags", "--force", "origin", "master", cwd=SOURCE)
  run("git", "reset", "--quiet", "--hard", "origin/master", cwd=SOURCE)


def update() -> None:
  now = datetime.now(timezone.utc)
  asked = ASKED.exists()
  status = read_status()
  commit = run("git", "log", "-1", "--format=%H", "--", *APP_PATHS, cwd=SOURCE)
  if not is_due(status, commit, now, asked):
    write_status(status)
    return
  with tempfile.NamedTemporaryFile(suffix=".json") as listed:
    run("xcrun", "devicectl", "list", "devices", "--json-output", listed.name)
    phone = paired_phone(json.loads(Path(listed.name).read_text()))
  if phone is None:
    write_status(status, state="waiting", error=None)
    return
  status = write_status(status, state="building", error=None)
  try:
    set_aside_old_profiles(now)
    ENV.update(CONFIGS="Release", DEVICE_NAME=phone)
    run(APP / "scripts/deploy.sh", "build")
    if not install_when_unlocked(status):
      return
    expires = profile(EMBEDDED)["ExpirationDate"].replace(tzinfo=timezone.utc)
  except Exception as error:
    print(error, file=sys.stderr)
    ASKED.unlink(missing_ok=True)
    notify(f"The iPhone app could not be updated. {reason(str(error))}")
    write_status(status, state="failed", error=reason(str(error)), failed_at=now.isoformat(), failed_commit=commit)
    return
  ASKED.unlink(missing_ok=True)
  write_status(
    status,
    state="installed",
    commit=commit,
    build=run("git", "rev-list", "--count", "HEAD", cwd=SOURCE),
    installed_at=datetime.now(timezone.utc).isoformat(),
    expires_at=expires.isoformat(),
    failed_at=None,
    failed_commit=None,
  )


def install() -> None:
  here = Path(__file__).resolve().parents[1]
  configs = [here / "Config" / name for name in ("Dev.xcconfig", "Prod.xcconfig")]
  missing = [str(path) for path in configs if not path.exists()]
  if missing:
    sys.exit(f"Fill these in first (see README.md): {', '.join(missing)}")
  BASE.mkdir(parents=True, exist_ok=True)
  if not SOURCE.exists():
    run("git", "clone", "--quiet", "--filter=blob:none", "--branch", "master", REPO, SOURCE)
  if here != APP.resolve():
    for path in configs:
      shutil.copy2(path, APP / "Config" / path.name)
  AGENT.parent.mkdir(parents=True, exist_ok=True)
  agent = {
    "Label": LABEL,
    "ProgramArguments": ["/usr/bin/python3", str(APP / "scripts/keep_current.py")],
    "StartInterval": 1800,
    "RunAtLoad": True,
    "StandardOutPath": str(BASE / "log"),
    "StandardErrorPath": str(BASE / "log"),
  }
  AGENT.write_bytes(plistlib.dumps(agent))
  domain = f"gui/{os.getuid()}"
  for label in (LABEL, RETIRED_LABEL):
    subprocess.run(["launchctl", "bootout", f"{domain}/{label}"], stderr=subprocess.DEVNULL)
  AGENT.with_name(f"{RETIRED_LABEL}.plist").unlink(missing_ok=True)
  run("launchctl", "bootstrap", domain, AGENT)
  print(f"Installed. It says how it goes in {STATUS}")


def main() -> None:
  if sys.argv[1:] == ["install"]:
    install()
  elif sys.argv[1:] == ["update"]:
    update()
  else:
    try:
      pull()
    except RuntimeError as error:
      write_status(read_status(), pull_error=reason(str(error)))
      sys.exit(str(error))
    write_status(read_status(), pull_error=None)
    # Again from the top, as the version just pulled.
    os.execv(sys.executable, [sys.executable, __file__, "update"])


if __name__ == "__main__":
  main()
