"""In-app assistant knowledge base + retrieval (RAG over the repo's own docs).

Powers the floating assistant widget in the Streamlit UI (top-right) and
POST /assistant/chat. No new dependency: retrieval is a small TF-IDF-style
scorer over chunked markdown (stdlib only).

Sources (loaded from the repo root at first use):
  - README.md, CLIENT-SESSION-CLICKPATH-CHEATSHEET.md, IMPROVEMENTS.md,
    IMPLEMENTATION-PLAN-2026-10-13.md
  - A hand-written FAQ (startup commands, agent map, pipeline order,
    troubleshooting) — the questions people actually ask in a live demo.
  - Module docstrings of app/agents/agent*.py (parsed with ast, no import).

Answers use the existing app/core/llm.py client with the retrieved context.
When the LLM is off or unreachable, the answer is built from the retrieved
chunks instead and says so honestly (provenance "template").

Screenshot honesty: an uploaded screenshot is read with SenseNova
vision FIRST (POST /assistant/chat-image); if vision fails for any
reason the endpoint falls back to local Tesseract OCR automatically,
and the response says which method read it — plus vision_error, the
short reason vision failed. When no text can be read at all, the
answer says plainly that the image itself cannot be seen.
"""
import ast
import logging
import math
import re
from pathlib import Path

log = logging.getLogger(__name__)

ROOT_DIR = Path(__file__).resolve().parents[1]

_DOC_FILES = [
    "README.md",
    "CLIENT-SESSION-CLICKPATH-CHEATSHEET.md",
    "IMPROVEMENTS.md",
    "IMPLEMENTATION-PLAN-2026-10-13.md",
]

VISION_NOTE = (
    "I can't read screenshots — this chat model is text-only, so no image "
    "was sent or analysed. I answered from your typed description below; "
    "paste the error/message text from the screenshot and I'll point to "
    "the exact step."
)

OCR_NOTE = (
    "I read the text from your screenshot with local OCR on this PC "
    "(the image never left the machine). I can see the WORDS, not the "
    "layout, colours or pictures — OCR can misread characters, so check "
    "the extracted text shown under the upload."
)

VISION_NOTE_OK = (
    "I looked at your screenshot with SenseNova vision and read what it "
    "shows — the exact visible text is quoted below."
)

# Hand-written FAQ: the questions people actually ask in a live demo.
_FAQ = [
    ("How to start the platform (Windows)",
     "Two terminals in the project folder (E:\\autonomous-research-platform). "
     "Terminal 1 — backend: uvicorn app.main:app --reload  (http://localhost:8000, "
     "API docs at /docs). Terminal 2 — dashboard: set the backend URL first in "
     "PowerShell ($env:BACKEND_URL='http://localhost:8000') then: "
     "streamlit run ui/app.py  (http://localhost:8501). "
     "On macOS/Linux: BACKEND_URL=http://localhost:8000 streamlit run ui/app.py. "
     "First run only: python -m venv .venv, activate it, pip install -r requirements.txt."),
    ("How to start the platform (first install)",
     "python -m venv .venv, then activate it (Windows: .venv\\Scripts\\activate; "
     "macOS/Linux: source .venv/bin/activate), then pip install -r requirements.txt. "
     "Then start the backend (uvicorn app.main:app --reload) and the dashboard "
     "(streamlit run ui/app.py)."),
    ("What each agent does (1-12)",
     "Agent 1 Discovery: searches Semantic Scholar + PubMed, dedupes by DOI/title, "
     "tries a legal open-access PDF download. Agent 2 Extraction: parses PDFs, "
     "indexes passages, builds source-anchored evidence (every claim has page + "
     "source link). Agent 3 Gaps: proposes theoretical/empirical/population/"
     "methodological gaps, then counter-searches prior art to try to disprove each. "
     "Agent 4 Design: builds reviewable protocols (RQs, hypotheses, measurement "
     "model with validated scales, ethics checklist). Agent 5 Analysis: reproducible "
     "statistics on an uploaded CSV (descriptives, t-test, ANOVA, chi2, correlation, "
     "regression, full suite) + a saved reproduction script. Agent 6 Writing: drafts "
     "manuscript sections only from approved materials, exports Word .docx. Agent 7 "
     "Audit: independent check of claims, numbers, DOIs and causal wording; HIGH "
     "severity blocks the pipeline. Agent 8 Memory: projects, decisions, activity "
     "feed. Agent 9 Cross-domain: bridges constructs to another domain with "
     "dual-domain citations. Agent 10 Systematic review: PICO, screening, PRISMA, "
     "meta-analysis. Agent 11 Journal: scope matching from a 48-journal knowledge "
     "base (scores only — never submits). Agent 12 Intelligence: saved literature "
     "watches and alerts."),
    ("Pipeline order and approval gates",
     "Discovery (Agent 1) -> Extraction (Agent 2) -> researcher APPROVES evidence "
     "-> Gap discovery (Agent 3) -> researcher APPROVES at least one gap -> Design "
     "(Agent 4) -> researcher APPROVES a protocol -> Audit (Agent 7) -> Analysis "
     "(Agent 5, needs a CSV) -> researcher APPROVES the run -> Writing (Agent 6) "
     "-> researcher APPROVES the manuscript -> Final audit (Agent 7) -> task "
     "VERIFIED. Use the task-linked 'Advance pipeline' sections, not the standalone "
     "buttons at the top of each tab — standalone runs are exploration only and do "
     "not move the task forward."),
    ("How to add papers",
     "Discovery tab -> 'Add your own papers (bulk upload)': upload PDFs, the title/"
     "authors/journal/year/DOI auto-fill from the first page and are editable in the "
     "table, then 'Add all N papers'. Or run a discovery search (Semantic Scholar + "
     "PubMed) and use 'Try OA download' or 'Manual PDF upload' per paper. Papers "
     "without a legal PDF are marked needs_pdf_upload — upload one, then Resume the "
     "task from the Tasks tab."),
    ("What CSV does Agent 5 need",
     "One row per respondent, one column per measured variable (e.g. trust_av_1to7, "
     "perceived_risk_1to7, acceptance_intention_1to7, plus demographics), headers in "
     "the first row. Upload it in the Analysis tab under 'Advance pipeline' and pick "
     "an analysis type — 'full_suite' runs descriptives + correlations + OLS "
     "regression in one click (outcome auto-detected). Every run saves a reproduction "
     "script: download it with 'Repro script'. For a demo, clearly-labeled synthetic "
     "data is fine — say so out loud ('synthetic data so you can see the machinery; "
     "in your project you upload your own CSV')."),
    ("LLM key setup and what happens when it is off",
     "Sidebar -> 'LLM settings': paste the API key once and click 'Save LLM key'. "
     "It is saved to the gitignored .env and takes effect immediately (no restart), "
     "and survives restarts. Without a key the sidebar shows 'LLM: off — template "
     "mode' and every agent uses deterministic templates — the pipeline still works, "
     "RQs and manuscript prose are just plainer. If the sidebar says active but a "
     "warning shows the last call failed, the provider (SenseNova) is flaky right now "
     "(empty responses / timeouts happen); the platform retries once, then falls back "
     "to templates. Never paste the key in chat."),
    ("Journal matching caveat",
     "Agent 11 matches by scope keywords against a 48-journal knowledge base "
     "(including transport journals: Transportation Research Parts A/E/F, Accident "
     "Analysis & Prevention, Journal of Safety Research, Travel Behaviour and "
     "Society). Scores only — the system never submits. APCs and requirements are "
     "date-stamped; always verify on the official journal page before submitting."),
    ("How the assistant reads screenshots (vision first, OCR fallback)",
     "Upload a screenshot in the assistant (top-right 'Ask the assistant') "
     "and ask your question. The screenshot is read with SenseNova vision "
     "FIRST (the model accepts image input); if vision fails for any reason, "
     "the assistant automatically falls back to local Tesseract OCR on your "
     "PC — no action needed from you. The answer shows which method read it "
     "('SenseNova vision' or 'OCR'). OCR reads WORDS, not layout, colours or "
     "pictures, so check the extracted text shown under the upload. OCR needs "
     "Tesseract on the PC — if it isn't installed yet: winget install "
     "UB-Mannheim.TesseractOCR (or the installer at "
     "https://github.com/UB-Mannheim/tesseract/wiki), then restart Streamlit. "
     "Python packages: pip install pytesseract Pillow."),
    ("How to fix a weak protocol (regenerate)",
     "On the protocol card in the Protocols tab, open 'Regenerate protocol', "
     "leave Constructs blank to re-extract them from the evidence (or type your "
     "own, comma-separated), pick the design type, and click Regenerate. The old "
     "version is kept as 'superseded' — never deleted. If the LLM is off or times "
     "out, the regeneration still works: RQs fall back to a construct-aware "
     "template that names the real constructs from your research question."),
    ("Troubleshooting: backend unreachable",
     "The sidebar shows 'Backend unreachable'. Check Terminal 1 is still running "
     "uvicorn (restart it: Ctrl+C, then uvicorn app.main:app --reload from the "
     "project folder). Check the Backend URL in the sidebar is http://localhost:8000."),
    ("Troubleshooting: LLM timeouts",
     "SenseNova sometimes returns an empty response or times out after 90 seconds. "
     "The platform retries once, then uses templates — the run still completes. "
     "Wait a minute and try again, or continue with templates; nothing is lost. "
     "The sidebar shows the last failure reason when one happened."),
    ("Troubleshooting: task stuck at needs_pdf_upload",
     "Agent 1 found papers but none has a legal PDF. Upload PDFs in the Discovery "
     "tab (per paper, or bulk upload), then go to the Tasks tab and click Resume on "
     "the task."),
    ("Troubleshooting: port already in use",
     "If uvicorn says the port is already in use, the backend is already running "
     "in another terminal — reuse it instead of starting a second one. Same for "
     "Streamlit on port 8501."),
]

_TOKEN_RE = re.compile(r"[a-z0-9]{3,}")
_HEADING_RE = re.compile(r"^#{1,3}\s+(.*)$", re.MULTILINE)


def _tokens(text: str) -> list:
    return _TOKEN_RE.findall((text or "").lower())


def _chunk_markdown(source: str, text: str, max_chars: int = 1200) -> list:
    """Split markdown by headings into (source, heading, text) chunks."""
    chunks = []
    parts = _HEADING_RE.split(text)
    # split() yields [preamble, heading1, body1, heading2, body2, ...]
    preamble = parts[0].strip()
    if preamble:
        chunks.append((source, "overview", preamble[:max_chars]))
    for i in range(1, len(parts) - 1, 2):
        heading, body = parts[i].strip(), parts[i + 1].strip()
        if not body:
            continue
        body = body[:max_chars]
        chunks.append((source, heading, body))
    if not chunks and text.strip():
        chunks.append((source, "overview", text.strip()[:max_chars]))
    return chunks


def _agent_docstrings() -> list:
    """Module docstrings of the 12 agents, parsed with ast (no import)."""
    chunks = []
    agents_dir = ROOT_DIR / "app" / "agents"
    for path in sorted(agents_dir.glob("agent*.py")):
        try:
            tree = ast.parse(path.read_text(encoding="utf-8"))
            doc = ast.get_docstring(tree) or ""
        except Exception:
            continue
        doc = " ".join(doc.split())
        if len(doc) < 40:
            continue
        chunks.append((f"agents/{path.name}", path.stem, doc[:1200]))
    return chunks


def _build_chunks() -> list:
    """All knowledge chunks as dicts: source / heading / text / tokens."""
    raw = []
    for name in _DOC_FILES:
        p = ROOT_DIR / name
        if not p.exists():
            log.warning("Assistant KB: missing doc %s", name)
            continue
        raw.extend(_chunk_markdown(name, p.read_text(encoding="utf-8")))
    for heading, text in _FAQ:
        raw.append(("FAQ", heading, text))
    raw.extend(_agent_docstrings())
    chunks = []
    for source, heading, text in raw:
        toks = _tokens(f"{heading} {text}")
        if len(toks) < 5:
            continue
        chunks.append({"source": source, "heading": heading,
                       "text": text, "tokens": set(toks)})
    return chunks


class KnowledgeBase:
    """In-memory chunk index with IDF-weighted keyword retrieval."""

    def __init__(self, chunks: list | None = None):
        self.chunks = chunks if chunks is not None else _build_chunks()
        self._idf = {}
        n = max(len(self.chunks), 1)
        df = {}
        for c in self.chunks:
            for t in c["tokens"]:
                df[t] = df.get(t, 0) + 1
        for t, d in df.items():
            self._idf[t] = math.log(1 + n / d)

    def retrieve(self, question: str, top_n: int = 4) -> list:
        """Top chunks for a question, each with a score. Empty list if none."""
        q_toks = [t for t in _tokens(question)]
        if not q_toks:
            return []
        q_set = set(q_toks)
        scored = []
        for c in self.chunks:
            shared = q_set & c["tokens"]
            if not shared:
                continue
            score = sum(self._idf.get(t, 0.0) for t in shared)
            # Bonus when the question's words appear in the heading.
            heading_toks = set(_tokens(c["heading"]))
            score += 2.0 * sum(self._idf.get(t, 0.0)
                               for t in shared & heading_toks)
            scored.append((score, c))
        scored.sort(key=lambda s: s[0], reverse=True)
        return [{"source": c["source"], "heading": c["heading"],
                 "text": c["text"], "score": round(s, 2)}
                for s, c in scored[:top_n]]


_KB: KnowledgeBase | None = None


def get_kb() -> KnowledgeBase:
    global _KB
    if _KB is None:
        _KB = KnowledgeBase()
    return _KB


def _template_answer(question: str, hits: list, llm_note: str,
                     screenshot_note: str = "") -> str:
    """Honest fallback answer built from retrieved chunks (no LLM)."""
    lines = []
    if screenshot_note:
        lines.append(screenshot_note)
        lines.append("")
    if hits:
        top = hits[0]
        lines.append(f"From the platform docs ({top['source']} — "
                     f"{top['heading']}):")
        lines.append("")
        lines.append(top["text"][:900])
        if len(hits) > 1:
            lines.append("")
            lines.append("Also relevant:")
            for h in hits[1:3]:
                lines.append(f"- {h['source']} — {h['heading']}: "
                             f"{h['text'][:220]}")
    else:
        lines.append("I couldn't find that in the platform docs. Try asking "
                     "about starting the platform, what an agent does, the "
                     "pipeline steps, adding papers, the analysis CSV, or "
                     "the LLM key.")
    if llm_note:
        lines.append("")
        lines.append(f"({llm_note})")
    return "\n".join(lines)


def answer(question: str, screenshot_attached: bool = False,
           screenshot_text: str | None = None,
           screenshot_method: str | None = None,
           top_n: int = 4) -> dict:
    """Answer a platform question. Returns answer/provenance/sources.

    Provenance is 'llm' when the model answered, 'template' when the LLM
    was off/unreachable (the answer then says so).

    screenshot_text is the text read from the user's screenshot — either
    SenseNova vision's transcription (screenshot_method="sensenova-vision")
    or local OCR (screenshot_method="ocr"; see app/screenshot_ocr.py).
    It is used for retrieval AND passed to the LLM, so the answer is
    grounded in what the screenshot actually says. When a screenshot was
    attached but no text could be read, the answer says plainly that the
    image itself cannot be seen.
    """
    from app.core import llm as llm_client

    q = (question or "").strip()
    ocr = (screenshot_text or "").strip()
    if screenshot_method == "sensenova-vision" and ocr:
        screenshot_note = VISION_NOTE_OK
    elif screenshot_method == "ocr" and ocr:
        screenshot_note = OCR_NOTE
    elif screenshot_attached:
        screenshot_note = VISION_NOTE
    else:
        screenshot_note = ""
    retrieval_query = f"{q} {ocr}" if ocr else q
    hits = get_kb().retrieve(retrieval_query, top_n=top_n) if q else []
    sources = [f"{h['source']} — {h['heading']}" for h in hits]

    if not llm_client.is_configured():
        return {
            "answer": _template_answer(
                q, hits,
                "Template answer: the LLM is off (no API key configured) — "
                "the sidebar 'LLM settings' can turn it on.",
                screenshot_note),
            "provenance": "template",
            "sources": sources,
            "llm_note": "LLM off — no API key configured.",
            "screenshot_method": screenshot_method or "none",
        }

    context = "\n\n".join(
        f"[{h['source']} — {h['heading']}]\n{h['text']}" for h in hits)
    ocr_section = ""
    if ocr:
        label = ("WHAT SENSE NOVA VISION SAW IN THE SCREENSHOT"
                 if screenshot_method == "sensenova-vision" else
                 "TEXT READ FROM THE USER'S SCREENSHOT (local OCR — may "
                 "contain misread characters)")
        ocr_section = f"\n\n{label}:\n{ocr[:2000]}"
    prompt = (
        "You are the help assistant for the Autonomous Research Platform. "
        "Answer the user's question using ONLY the documentation below and, "
        "when present, the text read from their screenshot. "
        "Be concrete: name the exact buttons, tabs and commands. If the "
        "docs don't cover it, say so plainly instead of inventing.\n\n"
        f"DOCUMENTATION:\n{context or '(no relevant docs found)'}"
        f"{ocr_section}\n\n"
        f"QUESTION: {q}\n\n"
        "ANSWER (short, step-by-step when it is a how-to):"
    )
    try:
        text = llm_client.complete(
            prompt,
            system="You answer questions about the Autonomous Research "
                   "Platform from its own documentation. You never invent "
                   "features, buttons, or commands.",
            max_tokens=700, temperature=0.3)
    except Exception as exc:
        log.warning("Assistant LLM call failed (%s); using template.", exc)
        return {
            "answer": _template_answer(
                q, hits,
                "Template answer: the LLM did not respond "
                f"({exc}); the docs above still apply.",
                screenshot_note),
            "provenance": "template",
            "sources": sources,
            "llm_note": f"LLM call failed: {exc}",
            "screenshot_method": screenshot_method or "none",
        }

    lines = []
    if screenshot_note:
        lines.append(screenshot_note)
        lines.append("")
    lines.append(text.strip())
    return {"answer": "\n".join(lines), "provenance": "llm",
            "sources": sources, "llm_note": None,
            "screenshot_method": screenshot_method or "none"}
