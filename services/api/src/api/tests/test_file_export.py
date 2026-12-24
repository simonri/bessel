import io
import tarfile
from pathlib import Path

import pytest
from api.common.file_export import export_files
from api.common.file_storage import LocalFileStorage, S3FileStorage, StorageNotConfiguredError, UnconfiguredFileStorage
from botocore.stub import Stubber


async def _export(storage: LocalFileStorage) -> bytes:
  out = io.BytesIO()
  await export_files(storage, out)
  return out.getvalue()


class TestFileExport:
  @pytest.mark.asyncio
  async def test_holds_every_file_and_is_the_same_every_time(self, tmp_path: Path) -> None:
    stored = {"documents/b.pdf": b"receipt", "task_attachments/a": b"image", "documents/a.pdf": b""}
    first, second = LocalFileStorage(tmp_path / "one"), LocalFileStorage(tmp_path / "two")
    for key, content in stored.items():
      await first.put(key, content, "application/pdf")
    for key, content in reversed(stored.items()):
      await second.put(key, content, "application/pdf")

    exported = await _export(first)

    with tarfile.open(fileobj=io.BytesIO(exported)) as tar:
      assert {m.name: tar.extractfile(m).read() for m in tar.getmembers()} == stored
    assert await _export(second) == exported

  @pytest.mark.asyncio
  async def test_a_file_deleted_meanwhile_is_left_out(self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    storage = LocalFileStorage(tmp_path)
    await storage.put("kept", b"1", "text/plain")

    async def keys() -> list[str]:
      return ["gone", "kept"]

    monkeypatch.setattr(storage, "keys", keys)
    with tarfile.open(fileobj=io.BytesIO(await _export(storage))) as tar:
      assert tar.getnames() == ["kept"]

  @pytest.mark.asyncio
  async def test_fails_without_storage_instead_of_backing_up_nothing(self) -> None:
    with pytest.raises(StorageNotConfiguredError):
      await export_files(UnconfiguredFileStorage(), io.BytesIO())

  @pytest.mark.asyncio
  async def test_lists_every_page_of_the_bucket(self) -> None:
    storage = S3FileStorage(endpoint_url="https://storage.example.com", bucket="files", access_key_id="id", secret_access_key="secret")
    with Stubber(storage.client) as stub:
      stub.add_response("list_objects_v2", {"IsTruncated": True, "NextContinuationToken": "more", "Contents": [{"Key": "a"}]}, {"Bucket": "files"})
      stub.add_response("list_objects_v2", {"IsTruncated": False, "Contents": [{"Key": "b"}]}, {"Bucket": "files", "ContinuationToken": "more"})
      assert await storage.keys() == ["a", "b"]
