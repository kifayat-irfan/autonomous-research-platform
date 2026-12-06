"""Provider-agnostic LLM client (OpenAI-compatible chat completions).

Configuration via environment variables:
  LLM_API_KEY   — API key. When unset/empty, the LLM is DISABLED and all
                  callers must fall back to deterministic templates.
  LLM_BASE_URL  — default https://token.sensenova.ai/v1
  LLM_MODEL     — default sensenova-6.8-flash-lite
  LLM_TIMEOUT   — request timeout in seconds (default 90)
  LLM_MAX_TOKENS — default 1500

On import, a gitignored .env at the repo root is loaded (never
overwriting variables already in the environment): the /llm/configure
endpoint writes the key there, so a saved key survives backend restarts
instead of silently dropping the LLM into template mode.

Design rules:
  - The platform NEVER fails just because the LLM is unavailable.
    is_configured() gates every call; complete() raises LLMError on
    failure so callers can fall back to templates.
  - The API key is never logged, never persisted, never returned.
"""
import logging
import os
from datetime import datetime, timezone
from pathlib import Path

log = logging.getLogger(__name__)

DEFAULT_BASE_URL = "https://token.sensenova.ai/v1"
DEFAULT_MODEL = "sensenova-6.8-flash-lite"

# Last LLM failure, kept in-process so the UI can show it honestly:
# the sidebar says "LLM: active" when a key is configured, but the
# endpoint itself can still fail (observed 2026-11-15: content-less
# responses + 90s connect timeouts while the indicator said active).
# Agents fall back to templates silently; this record makes the failure
# visible instead. Never holds the key.
_last_error: dict = {"message": None, "at": None}


def _record_error(message: str) -> None:
    _last_error["message"] = message
    _last_error["at"] = datetime.now(timezone.utc).isoformat()


def last_error() -> dict:
    """Copy of the last LLM failure (message + UTC timestamp), or Nones."""
    return dict(_last_error)


def _load_dotenv(path: Path | None = None) -> None:
    """Minimal .env loader (no third-party dependency).

    The /llm/configure endpoint writes the key to the gitignored .env, but
    nothing ever read it back — every backend restart lost the key and the
    LLM silently fell back to template mode (observed 2026-11-15). Load it
    once at import so restarts keep the key. Never overwrites variables
    already present in the environment.
    """
    env_path = path or Path(__file__).resolve().parents[2] / ".env"
    try:
        lines = env_path.read_text(encoding="utf-8").splitlines()
    except OSError:
        return
    for line in lines:
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        key = key.strip()
        value = value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
            value = value[1:-1]
        if key and key not in os.environ:
            os.environ[key] = value


_load_dotenv()


class LLMError(Exception):
    """LLM call failed — caller should fall back to templates."""


def is_configured() -> bool:
    return bool(os.environ.get("LLM_API_KEY", "").strip())


def _config() -> dict:
    return {
        "api_key": os.environ.get("LLM_API_KEY", "").strip(),
        "base_url": os.environ.get("LLM_BASE_URL",
                                   DEFAULT_BASE_URL).rstrip("/"),
        "model": os.environ.get("LLM_MODEL", DEFAULT_MODEL),
        "timeout": float(os.environ.get("LLM_TIMEOUT", "90")),
        "max_tokens": int(os.environ.get("LLM_MAX_TOKENS", "1500")),
    }


def _extract_text(data) -> str:
    """Pull the assistant text out of a chat-completions payload.

    Defensive: providers sometimes return a message without 'content'
    (reasoning-only / empty message), and some return vision replies as a
    LIST of content parts ([{"type": "text", "text": "..."}]) instead of
    a plain string — the list form used to be read as "" and every vision
    call failed with "empty text" even when the model had answered.
    Never raise KeyError/IndexError — return "" so the caller can retry
    or fall back.
    """
    try:
        choices = data.get("choices") or []
        message = choices[0].get("message") or {}
        text = message.get("content") or ""
    except (AttributeError, IndexError, TypeError):
        return ""
    if isinstance(text, str):
        return text.strip()
    if isinstance(text, list):
        parts = []
        for part in text:
            if isinstance(part, str):
                parts.append(part)
            elif isinstance(part, dict) and isinstance(part.get("text"), str):
                parts.append(part["text"])
        return " ".join(p.strip() for p in parts if p.strip()).strip()
    return ""


def _chat(messages, max_tokens: int | None = None,
          temperature: float = 0.4) -> str:
    """POST one chat-completions request (one retry on empty content).

    Shared by complete() and complete_with_image(). Raises LLMError on any
    failure so callers can fall back (templates / OCR).
    """
    cfg = _config()
    if not cfg["api_key"]:
        raise LLMError("LLM_API_KEY not set — LLM disabled.")
    try:
        import requests
    except ImportError as exc:
        raise LLMError("requests library not available.") from exc

    url = cfg["base_url"] + "/chat/completions"
    # The provider sometimes returns HTTP 200 with a message that carries no
    # 'content' (observed live 2026-11-15: SenseNova answered v1 fine, then
    # v2 with a content-less message). Treat a missing/empty content as a
    # transient failure and retry ONCE before giving up — every caller
    # already falls back to templates on LLMError.
    for attempt in range(2):
        try:
            resp = requests.post(
                url,
                headers={"Authorization": f"Bearer {cfg['api_key']}",
                         "Content-Type": "application/json"},
                json={"model": cfg["model"],
                      "messages": messages,
                      "temperature": temperature,
                      "max_tokens": max_tokens or cfg["max_tokens"]},
                timeout=cfg["timeout"])
        except Exception as exc:
            # Front-load the useful bit: a bare requests exception buries
            # "timed out" at the end of a long pool/URL string, so the
            # user-visible reason would read as a wall of connection
            # internals. Classify timeouts into one short sentence.
            msg = str(exc)
            if "timed out" in msg.lower() or "timeout" in msg.lower():
                short = (f"LLM request timed out after "
                         f"{cfg['timeout']:.0f}s")
            else:
                short = f"LLM request failed: {msg[:200]}"
            _record_error(short)
            raise LLMError(short) from exc

        if resp.status_code != 200:
            _record_error(f"LLM HTTP {resp.status_code}: "
                          f"{resp.text[:200]}")
            raise LLMError(f"LLM HTTP {resp.status_code}: "
                           f"{resp.text[:300]}")
        try:
            data = resp.json()
        except ValueError as exc:
            _record_error(f"LLM response is not JSON: {exc}")
            raise LLMError(f"LLM response is not JSON: {exc}") from exc
        text = _extract_text(data)
        if text:
            _last_error["message"] = None
            _last_error["at"] = None
            return text
        if attempt == 0:
            log.warning("LLM returned no content (attempt 1/2); retrying once.")
    _record_error("LLM returned empty text.")
    raise LLMError("LLM returned empty text.")


def complete(prompt: str, system: str | None = None,
             max_tokens: int | None = None,
             temperature: float = 0.4) -> str:
    """Single text chat completion. Raises LLMError on any failure."""
    messages = []
    if system:
        messages.append({"role": "system", "content": system})
    messages.append({"role": "user", "content": prompt})
    return _chat(messages, max_tokens=max_tokens, temperature=temperature)


VISION_PROMPT = (
    "You are looking at a screenshot from the Autonomous Research Platform "
    "dashboard (or an error dialog). Transcribe ALL visible text exactly — "
    "error messages, buttons, status lines, tab names — then in one sentence "
    "say what the user is probably stuck on. Do not invent text that is not "
    "visible. If no text is visible, reply exactly: "
    "No readable text in this screenshot."
)


def _prepare_image_b64(image_bytes: bytes, max_dim: int = 1568) -> str:
    """Downscale + JPEG-encode screenshot bytes for a vision call.

    Returns a data URI. Raises LLMError if Pillow is missing.
    """
    try:
        import base64
        import io
        from PIL import Image
    except ImportError as exc:
        raise LLMError(
            "Pillow is not installed — cannot prepare images.") from exc
    img = Image.open(io.BytesIO(image_bytes))
    if img.mode != "RGB":
        img = img.convert("RGB")
    if max(img.size) > max_dim:
        scale = max_dim / max(img.size)
        img = img.resize((int(img.width * scale), int(img.height * scale)),
                         Image.LANCZOS)
    buf = io.BytesIO()
    img.save(buf, format="JPEG", quality=85)
    b64 = base64.b64encode(buf.getvalue()).decode("ascii")
    return f"data:image/jpeg;base64,{b64}"


def complete_with_image(prompt: str, image_bytes: bytes,
                        max_tokens: int | None = None,
                        temperature: float = 0.3) -> str:
    """One vision chat completion (OpenAI-compatible image_url content).

    Raises LLMError on any failure — the caller falls back to local OCR.
    Whether the endpoint REALLY accepts images is proven by this call
    succeeding at runtime, never assumed from docs: SenseNova's own API
    guide says sensenova-6.8-flash-lite accepts OpenAI Vision-compatible
    image input (URL + Base64), but the model is a preview and the
    endpoint has been flaky (empty responses, 90s timeouts), so every
    failure here must degrade to OCR automatically.
    """
    data_uri = _prepare_image_b64(image_bytes)
    messages = [{
        "role": "user",
        "content": [
            {"type": "text", "text": prompt},
            {"type": "image_url", "image_url": {"url": data_uri}},
        ],
    }]
    return _chat(messages, max_tokens=max_tokens or 600,
                 temperature=temperature)


def status() -> dict:
    """Safe status for UI display — never includes the key."""
    cfg = _config()
    return {"configured": is_configured(),
            "base_url": cfg["base_url"],
            "model": cfg["model"],
            "last_error": _last_error["message"],
            "last_error_at": _last_error["at"]}
