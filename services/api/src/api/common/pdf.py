import threading
from collections.abc import Iterator
from contextlib import contextmanager

import pypdfium2

from api.exceptions import ValidationError

# PDFium keeps state of its own, so two threads inside it at once can crash the process.
_pdfium = threading.Lock()


@contextmanager
def open_pdf(content: bytes) -> Iterator[pypdfium2.PdfDocument]:
  """A PDF to read, one at a time in the whole process."""
  with _pdfium:
    try:
      pdf = pypdfium2.PdfDocument(content)
    except pypdfium2.PdfiumError as error:
      message = "This PDF is password-protected." if "password" in str(error).lower() else "This PDF couldn't be read."
      raise ValidationError(message) from error
    try:
      yield pdf
    finally:
      pdf.close()
