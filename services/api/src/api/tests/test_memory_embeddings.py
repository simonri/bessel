import time
from collections.abc import Iterable, Iterator
from typing import Self

import numpy as np
import pytest

from api.memory.embeddings import LocalEmbedder


class FakeModel:
  loads = 0

  def __new__(cls, *args: object, **kwargs: object) -> Self:
    cls.loads += 1
    return super().__new__(cls)

  def __init__(self, *args: object, **kwargs: object) -> None: ...

  def embed(self, texts: Iterable[str]) -> Iterator[np.ndarray]:
    return (np.array([float(len(text))]) for text in texts)


@pytest.fixture
def model(monkeypatch: pytest.MonkeyPatch) -> type[FakeModel]:
  monkeypatch.setattr(FakeModel, "loads", 0)
  monkeypatch.setattr("fastembed.TextEmbedding", FakeModel)
  return FakeModel


def wait_until_unloaded(embedder: LocalEmbedder) -> None:
  deadline = time.monotonic() + 5
  while embedder._loaded is not None:
    assert time.monotonic() < deadline, "The model was never let go"
    time.sleep(0.01)


@pytest.mark.asyncio
class TestLocalEmbedder:
  async def test_the_model_is_let_go_when_idle_and_loaded_again_when_needed(self, model: type[FakeModel]) -> None:
    embedder = LocalEmbedder("model", None, idle_seconds=0.05)
    assert await embedder.query("abc") == [3.0]

    wait_until_unloaded(embedder)

    assert await embedder.query("abcd") == [4.0]
    assert model.loads == 2

  async def test_a_search_puts_off_letting_go(self, model: type[FakeModel]) -> None:
    embedder = LocalEmbedder("model", None, idle_seconds=60)
    await embedder.query("abc")
    first = embedder._unload_timer
    await embedder.query("abc")

    assert first is not None and first.finished.is_set()
    assert embedder._unload_timer is not None and not embedder._unload_timer.finished.is_set()
    assert model.loads == 1
    embedder._unload_timer.cancel()

  async def test_the_model_stays_loaded_by_default(self, model: type[FakeModel]) -> None:
    embedder = LocalEmbedder("model", None)
    await embedder.query("abc")

    assert embedder._unload_timer is None
    assert embedder._loaded is not None
