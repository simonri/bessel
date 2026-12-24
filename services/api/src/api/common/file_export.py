"""Writes every stored file to stdout as one tar, for the server's nightly backup:

  python -m api.common.file_export > files.tar

The same files always give the same tar, so an incremental backup stores only what is new.
"""

import io
import sys
import tarfile
from typing import IO

import anyio

from api.common.file_storage import FileStorage, file_storage


async def export_files(storage: FileStorage, out: IO[bytes]) -> int:
  exported = 0
  with tarfile.open(fileobj=out, mode="w|") as tar:
    for key in sorted(await storage.keys()):
      content = await storage.get(key)
      if content is None:
        continue  # Deleted since the list was made.
      entry = tarfile.TarInfo(key)
      entry.size = len(content)
      tar.addfile(entry, io.BytesIO(content))
      exported += 1
  return exported


if __name__ == "__main__":
  count = anyio.run(export_files, file_storage(), sys.stdout.buffer)
  print(f"{count} files", file=sys.stderr)
