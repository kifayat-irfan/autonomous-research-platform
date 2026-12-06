"""In-app assistant endpoint (floating chatbot in the Streamlit UI).

POST /assistant/chat answers questions about THIS platform using RAG over
the repo's own docs (see app/assistant_kb.py).

POST /assistant/chat-image takes a screenshot upload + question and reads
the screenshot in this order (user's order, 2026-12-06):
  1. SenseNova vision FIRST — the image is sent to the chat-completions
     endpoint as OpenAI-compatible image_url content. SenseNova's own API
     guide says sensenova-6.8-flash-lite accepts vision input, but the
     model is a preview and the endpoint has been flaky, so success is
     proven at runtime only — never assumed from docs.
  2. If vision fails for ANY reason (no key, API error, images
     unsupported, timeout, empty reply), the endpoint AUTOMATICALLY falls
     back to local Tesseract OCR (app/screenshot_ocr.py) — the user does
     nothing; the switch is automatic. The response reports which method
     read the screenshot ("sensenova-vision" / "ocr" / "none") so the UI
     can show it.
"""
import logging

from fastapi import APIRouter, File, Form, HTTPException, UploadFile
from pydantic import BaseModel, Field

from app import assistant_kb
from app.core import llm as llm_client
from app.screenshot_ocr import read_screenshot_text

log = logging.getLogger(__name__)

router = APIRouter(prefix="/assistant", tags=["assistant"])

MAX_IMAGE_BYTES = 10 * 1024 * 1024  # 10 MB
_IMAGE_EXTS = (".png", ".jpg", ".jpeg", ".webp")


class AssistantChatRequest(BaseModel):
    question: str = Field(..., min_length=1, max_length=1000)
    screenshot_attached: bool = False
    # Text read from the screenshot by LOCAL OCR on the user's PC
    # (see app/screenshot_ocr.py). Only text is sent — never the image.
    screenshot_text: str | None = Field(default=None, max_length=3000)


@router.post("/chat", response_model=dict)
def assistant_chat(payload: AssistantChatRequest):
    """Answer a platform question (RAG + LLM, template fallback)."""
    question = (payload.question or "").strip()
    if not question:
        raise HTTPException(status_code=400,
                            detail="Ask a question first.")
    return assistant_kb.answer(
        question,
        screenshot_attached=payload.screenshot_attached,
        screenshot_text=payload.screenshot_text)


def _short_reason(exc: BaseException, limit: int = 240) -> str:
    """One-line, user-readable failure reason for the UI.

    Never includes keys, tokens or request bodies: LLMError messages are
    built only from the HTTP status / provider error body / exception
    text (the Authorization header never appears in them). Collapses
    whitespace and truncates so a long connection-pool traceback reads
    as one short line.
    """
    text = " ".join(str(exc).split())
    if len(text) > limit:
        return text[:limit].rstrip() + " …"
    return text


def _read_screenshot(question: str, image_bytes: bytes) -> dict:
    """Vision-first screenshot reading with automatic OCR fallback.

    Returns {"method", "text", "vision_error"} where method is
    "sensenova-vision", "ocr" or "none" and vision_error is a short
    user-readable reason vision failed (None when vision worked) — so
    the UI can say WHY the fallback happened instead of silently
    switching to OCR. Never raises for a vision/OCR failure — that is
    what the fallback chain is for.
    """
    method, text, vision_error = "none", None, None
    if llm_client.is_configured():
        try:
            vision_text = llm_client.complete_with_image(
                llm_client.VISION_PROMPT, image_bytes)
            if vision_text and "no readable text" not in vision_text.lower():
                return {"method": "sensenova-vision", "text": vision_text,
                        "vision_error": None}
            vision_error = ("Vision replied but found no readable text "
                            "in the screenshot")
            log.info("Vision returned no readable text; trying OCR.")
        except Exception as exc:
            vision_error = _short_reason(exc)
            log.warning("SenseNova vision failed (%s); falling back to OCR.",
                        vision_error)
    else:
        vision_error = "LLM key not configured — vision skipped"
    ocr_text, ocr_note = read_screenshot_text(image_bytes)
    if ocr_text:
        return {"method": "ocr", "text": ocr_text,
                "vision_error": vision_error}
    log.info("OCR also found nothing (%s).", ocr_note)
    return {"method": "none", "text": None, "vision_error": vision_error}


@router.post("/chat-image", response_model=dict)
def assistant_chat_image(question: str = Form(...),
                         file: UploadFile = File(...)):
    """Answer a question about an uploaded screenshot.

    Reads the screenshot with SenseNova vision first; on ANY vision
    failure automatically falls back to local Tesseract OCR. The response
    includes screenshot_method ("sensenova-vision" / "ocr" / "none"),
    vision_error (short user-readable reason vision failed, or None when
    vision worked) and, when text was read, screenshot_text, so the UI
    can show both the method and why the fallback happened.
    """
    q = (question or "").strip()
    if not q:
        raise HTTPException(status_code=400,
                            detail="Ask a question first.")
    if not file.filename or not file.filename.lower().endswith(_IMAGE_EXTS):
        raise HTTPException(status_code=400,
                            detail="Upload a screenshot image "
                                   "(PNG, JPG or WebP).")
    image_bytes = file.file.read()
    if len(image_bytes) > MAX_IMAGE_BYTES:
        raise HTTPException(status_code=400,
                            detail="Screenshot is too large (max 10 MB).")
    if not image_bytes:
        raise HTTPException(status_code=400, detail="Empty image file.")
    shot = _read_screenshot(q, image_bytes)
    out = assistant_kb.answer(
        q, screenshot_attached=True,
        screenshot_text=shot["text"],
        screenshot_method=(shot["method"]
                           if shot["method"] != "none" else None))
    out["screenshot_method"] = shot["method"]
    out["vision_error"] = shot.get("vision_error")
    if shot["text"]:
        out["screenshot_text"] = shot["text"][:2000]
    return out
