import unittest
from datetime import datetime, timedelta, timezone

from keep_current import is_due, is_locked, paired_phone, reason

NOW = datetime(2026, 10, 8, 12, tzinfo=timezone.utc)


def at(**ago: float) -> str:
  return (NOW - timedelta(**ago)).isoformat()


class TestIsDue(unittest.TestCase):
  fresh = {"commit": "a", "expires_at": at(days=-6)}

  def test_the_first_time(self) -> None:
    self.assertTrue(is_due({}, "a", NOW, False))

  def test_nothing_new(self) -> None:
    self.assertFalse(is_due(self.fresh, "a", NOW, False))

  def test_new_code(self) -> None:
    self.assertTrue(is_due(self.fresh, "b", NOW, False))

  def test_a_signature_running_out(self) -> None:
    self.assertTrue(is_due({**self.fresh, "expires_at": at(days=-2)}, "a", NOW, False))

  def test_asked_for(self) -> None:
    self.assertTrue(is_due(self.fresh, "a", NOW, True))

  def test_what_just_failed_waits_unless_the_code_changed(self) -> None:
    failed = {**self.fresh, "failed_commit": "b", "failed_at": at(hours=1)}
    self.assertFalse(is_due(failed, "b", NOW, False))
    self.assertTrue(is_due(failed, "c", NOW, False))
    self.assertTrue(is_due(failed, "b", NOW, True))
    self.assertTrue(is_due({**failed, "failed_at": at(hours=7)}, "b", NOW, False))


class TestPairedPhone(unittest.TestCase):
  def found(self, kind: str = "iPhone", tunnel: str = "disconnected", pairing: str = "paired") -> object:
    device = {
      "hardwareProperties": {"deviceType": kind},
      "connectionProperties": {"tunnelState": tunnel, "pairingState": pairing},
      "deviceProperties": {"name": "Phone"},
    }
    return paired_phone({"result": {"devices": [device]}})

  def test_one_in_reach(self) -> None:
    self.assertEqual(self.found(), "Phone")

  def test_away_unpaired_or_something_else(self) -> None:
    self.assertIsNone(self.found(tunnel="unavailable"))
    self.assertIsNone(self.found(pairing="unpaired"))
    self.assertIsNone(self.found(kind="iPad"))


class TestIsLocked(unittest.TestCase):
  def test_a_phone_to_unlock_is_not_a_failure(self) -> None:
    self.assertTrue(is_locked("Error mounting image: 0xe80000e2 (kAMDMobileImageMounterDeviceLocked: The device is locked.)"))
    self.assertFalse(is_locked("error: No profiles for 'com.example' were found"))


class TestReason(unittest.TestCase):
  def test_the_first_error_or_else_the_last_line(self) -> None:
    self.assertEqual(reason("Compiling\n/a/b.swift:1:2: error: no such type\nerror: later\n** BUILD FAILED **"), "no such type")
    self.assertEqual(reason("One\nThe phone is locked\n"), "The phone is locked")


if __name__ == "__main__":
  unittest.main()
