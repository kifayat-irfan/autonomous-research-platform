"""Local screenshot OCR (Tesseract) for the in-app assistant.

The chat model is text-only and cannot do vision, so screenshots are read
on the user's own machine with Tesseract OCR instead: the image never
leaves the PC, only the extracted TEXT is sent to the assistant endpoint
(alongside the question + RAG context).

Dependency: the `pytesseract` + `Pillow` packages (requirements.txt) AND
the Tesseract binary, which is a separate install:
  Windows:  winget install UB-Mannheim.TesseractOCR
            (or the installer at https://github.com/UB-Mannheim/tesseract/wiki)
  macOS:    brew install tesseract
  Ubuntu:   sudo apt-get install tesseract-ocr
Then restart Streamlit. NOTE (2026-12-06): Tesseract is ALREADY installed
on the user's Windows PC (from the Unified News API project), so no
install is needed there — the binary is found via PATH, or via the
standard install folder as a fallback. The install hint below is only
the graceful fallback for a machine without it.

This module NEVER raises for a missing dependency or a bad image: every
failure returns (None, human-readable note) so the widget degrades to
"paste the visible text" instead of crashing.
"""
import io
import logging
import os
import shutil

log = logging.getLogger(__name__)

# Standard Tesseract install folders (Windows installer default). Checked
# only when the binary is not on PATH — e.g. the installer ran without
# the "Add to PATH" option.
_WINDOWS_INSTALL_PATHS = (
    r"C:\Program Files\Tesseract-OCR\tesseract.exe",
    r"C:\Program Files (x86)\Tesseract-OCR\tesseract.exe",
)


def _find_tesseract() -> str | None:
    """Locate the Tesseract binary: PATH first, then standard install
    folders on Windows. Returns the path, or None if not installed."""
    found = shutil.which("tesseract")
    if found:
        return found
    if os.name == "nt":
        for cand in _WINDOWS_INSTALL_PATHS:
            if os.path.exists(cand):
                return cand
    return None

INSTALL_HINT = (
    "Tesseract is not installed on this PC. Install it with: "
    "winget install UB-Mannheim.TesseractOCR "
    "(or download the installer from "
    "https://github.com/UB-Mannheim/tesseract/wiki), "
    "then restart Streamlit. "
    "macOS: brew install tesseract. Ubuntu: sudo apt-get install tesseract-ocr."
)

LIBRARY_HINT = (
    "OCR library not installed — run: pip install pytesseract Pillow "
    "(then restart Streamlit)."
)

MAX_CHARS = 2000


def read_screenshot_text(image_bytes: bytes) -> tuple:
    """Extract text from screenshot bytes via local Tesseract OCR.

    Returns (text_or_None, note_or_None). On success text is the cleaned
    OCR output (max 2000 chars) and note is None. On any failure text is
    None and note explains what to do (install hint / closer crop / paste
    the text instead). Never raises.
    """
    try:
        import pytesseract
        from PIL import Image
    except ImportError:
        return None, LIBRARY_HINT
    tesseract_cmd = _find_tesseract()
    if tesseract_cmd is None:
        return None, INSTALL_HINT
    pytesseract.pytesseract.tesseract_cmd = tesseract_cmd
    try:
        img = Image.open(io.BytesIO(image_bytes)).convert("L")
        # Upscale small screenshots: Tesseract reads better at higher DPI.
        if max(img.size) < 1200:
            scale = 1200 / max(img.size)
            img = img.resize((int(img.width * scale),
                              int(img.height * scale)), Image.LANCZOS)
        text = pytesseract.image_to_string(img) or ""
        text = " ".join(text.split()).strip()
        if not text:
            return None, ("No text found in this screenshot — try a closer "
                          "crop of the message, or paste the error/message "
                          "text in the question box.")
        return text[:MAX_CHARS], None
    except Exception as exc:
        if type(exc).__name__ == "TesseractNotFoundError":
            return None, INSTALL_HINT
        log.warning("Screenshot OCR failed (%s): %s", type(exc).__name__, exc)
        return None, (f"OCR failed ({type(exc).__name__}: {exc}) — paste "
                      "the visible text in the question box instead.")
