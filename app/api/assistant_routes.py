"""In-app assistant endpoint (floating chatbot in the Streamlit UI).

POST /assistant/chat answers questions about THIS platform using RAG over
the repo's own docs (see app/assistant_kb.py). The screenshot flag is
honest by design: the chat model is text-only, so an uploaded screenshot
is never claimed to be read — the answer says so and works from the
user's typed description.
"""
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from app import assistant_kb

router = APIRouter(prefix="/assistant", tags=["assistant"])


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
