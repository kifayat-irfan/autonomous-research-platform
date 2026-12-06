"""Tests for the Round 5 delivery-day fixes (2026-12-06).

Covers:
  1. Agent 2: methodology picker prefers the paper's OWN method over a
     citation-led literature-review passage.
  2. Agent 3: junk keyword gaps ('theoretical', 'laws', 'reflect') are
     never emitted as "thin coverage" themes.
  3. Agent 6: Results section renders numbers for full_suite + anova
     (previously showed only a header + source line).
"""
import sys
from pathlib import Path
from types import SimpleNamespace

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from app.agents import agent2_extraction as agent2
from app.agents import agent3_gap_discovery as agent3
from app.agents import agent6_writing as agent6


def _mem_db():
    from sqlalchemy import create_engine
    from sqlalchemy.orm import sessionmaker
    from app.models.schemas import Base
    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(engine)
    return sessionmaker(bind=engine)()


# ---------------------------------------------------------------------------
# 1. Agent 2 — methodology picker
# ---------------------------------------------------------------------------

def _passage(text, page):
    return {"passage_text": text, "metadata": {"page_number": page}}


def test_citation_density_flags_citation_led_text():
    cited = ("Chiu and Tzeng (1999) used a questionnaire survey. "
             "Their results showed strong effects (Lee et al. 2020).")
    assert agent2._citation_density(cited) == 1.0
    own = ("We conducted a questionnaire survey. "
           "Data were collected at intersections.")
    assert agent2._citation_density(own) == 0.0


def test_method_sentence_score_penalises_citations():
    assert agent2._method_sentence_score(
        "We conducted a questionnaire survey of 220 road users.") > 0
    assert agent2._method_sentence_score(
        "Chiu and Tzeng (1999) used a questionnaire survey.") <= 0


def test_pick_methodology_prefers_own_method():
    cited = _passage(
        "Chiu and Tzeng (1999) used a questionnaire survey of 500 drivers. "
        "Their results showed strong effects.", 2)
    own = _passage(
        "We conducted a questionnaire survey. "
        "A total of 220 vulnerable road users participated. "
        "Data were collected at intersections in 2025.", 5)
    passage, text = agent2._pick_methodology([cited, own])
    assert passage is own
    assert "questionnaire survey" in text
    assert "Chiu" not in text


def test_pick_methodology_empty_is_none():
    assert agent2._pick_methodology([]) == (None, None)
    assert agent2._pick_methodology([_passage("   ", 1)]) == (None, None)


def test_extract_prefers_own_method_over_citation(monkeypatch):
    """End-to-end: top methodology hit is a cited study's method; the
    extract must still report THIS paper's method (page 5)."""
    def fake_query(paper_id, query_text, n_results):
        if "methodology" in query_text:
            return [
                _passage("Chiu and Tzeng (1999) used a questionnaire survey "
                         "of 500 drivers.", 2),
                _passage("We conducted a questionnaire survey of 220 "
                         "vulnerable road users. Data were collected at "
                         "intersections.", 5),
            ]
        if "objective" in query_text:
            return [_passage("This study examines trust in autonomous "
                             "vehicles among vulnerable road users.", 1)]
        return [_passage("Trust predicts acceptance of autonomous vehicles.",
                         6)]

    monkeypatch.setattr(agent2, "_query_passages", fake_query)
    ext = agent2.extract_structured_evidence(
        "p1", "trust AV", source_doi_or_url="https://doi.org/10.1/test")
    assert ext["methodology"] is not None
    assert "Chiu" not in ext["methodology"]["text"]
    assert "questionnaire" in ext["methodology"]["text"].lower()
    assert ext["methodology"]["page_number"] == 5


# ---------------------------------------------------------------------------
# 2. Agent 3 — no junk keyword gaps
# ---------------------------------------------------------------------------

def _seed_junk_themes(db):
    from app.models.schemas import Evidence, Paper
    db.add(Paper(id="p1", project_id="proj1", title="AV trust study",
                 journal="Transportation Research Part F",
                 source_link="https://example.org"))
    db.add(Evidence(
        id="e1", paper_id="p1", project_id="proj1",
        claim_text="Trust in autonomous vehicles depends on perceived risk "
                   "and prior experience.",
        objective="This study applies a theoretical framework of trust to "
                  "examine the laws of adoption.",
        method="survey", sample_size="n=120", page_number=3,
        verification_state="verified"))
    db.add(Evidence(
        id="e2", paper_id="p1", project_id="proj1",
        claim_text="Electric motorcycle adoption in Pakistan is driven by "
                   "cost savings and charging access.",
        objective="Examine adoption factors among riders.",
        method="survey", sample_size="n=150", page_number=4,
        verification_state="unverified"))
    db.commit()


def test_no_junk_keyword_gaps():
    """'theoretical' / 'laws' / 'reflect' must never become a gap theme
    (live failure 2026-11-15: researcher rejected 4 of 5 gaps)."""
    db = _mem_db()
    _seed_junk_themes(db)
    gaps = agent3.analyze_evidence_matrix_for_gaps("proj1", db)
    statements = " | ".join(g["gap_statement"] for g in gaps)
    assert "'theoretical'" not in statements
    assert "'laws'" not in statements
    assert "'reflect'" not in statements
    assert "'model'" not in statements
    # Real themes still surface.
    assert "'trust'" in statements or "'electric'" in statements
    db.close()


def test_theme_denylist_covers_observed_junk():
    for word in ("theoretical", "laws", "reflect", "framework", "model",
                 "effect", "association", "methodology"):
        assert word in agent3._THEME_DENYLIST


# ---------------------------------------------------------------------------
# 3. Agent 6 — Results section for full_suite + anova
# ---------------------------------------------------------------------------

def _full_suite_run():
    return SimpleNamespace(
        id="run12345678", analysis_type="full_suite",
        dataset_checksum="abc123def456",
        results_dict={
            "outcome": "acceptance_intention_1to7",
            "predictors": ["trust_av_1to7", "perceived_risk_1to7"],
            "descriptive": {"table": {}, "n": 220, "note": ""},
            "correlations": {
                "trust_av_1to7 ~ acceptance_intention_1to7": {
                    "r": 0.71, "p": 0.0001, "n": 220, "significant_05": True},
                "perceived_risk_1to7 ~ acceptance_intention_1to7": {
                    "r": -0.52, "p": 0.0002, "n": 220, "significant_05": True},
                "_note": "Correlations are associations.",
            },
            "regression": {
                "coefficients": [
                    {"term": "(Intercept)", "estimate": 1.2, "se": 0.3,
                     "t": 4.0, "p": 0.0001, "significant_05": True},
                    {"term": "trust_av_1to7", "estimate": 0.55, "se": 0.05,
                     "t": 11.0, "p": 0.0001, "significant_05": True},
                ],
                "r_squared": 0.62, "n": 220, "note": "",
            },
            "note": "Full suite.",
        })


def test_full_suite_results_show_numbers():
    """Previously the Results section showed only a header + source line
    for full_suite — the recommended one-click analysis."""
    text = agent6._sec_results(
        {"analyses": [_full_suite_run()], "evidence": []}, "")
    assert "n=220" in text
    assert "trust_av_1to7: b = 0.55" in text
    assert "R² = 0.62" in text
    assert "acceptance_intention_1to7" in text
    assert "r = 0.71" in text
    assert "n=?" not in text


def test_anova_results_show_numbers():
    run = SimpleNamespace(
        id="run87654321", analysis_type="anova",
        dataset_checksum="def456abc123",
        results_dict={"groups": ["pedestrian", "motorcyclist"],
                      "n_per_group": [50, 60], "means": [4.1, 3.8],
                      "F": 5.2, "p": 0.02, "eta_squared": 0.04,
                      "significant_05": True, "note": ""})
    text = agent6._sec_results({"analyses": [run], "evidence": []}, "")
    assert "F = 5.2" in text
    assert "eta² = 0.04" in text


def test_regression_results_unchanged():
    """Refactor guard: standalone regression still renders as before."""
    run = SimpleNamespace(
        id="run11112222", analysis_type="regression",
        dataset_checksum="aaaabbbbcccc",
        results_dict={
            "coefficients": [
                {"term": "trust_av_1to7", "estimate": 0.5, "se": 0.05,
                 "t": 10.0, "p": 0.0001, "significant_05": True}],
            "r_squared": 0.5, "n": 220, "note": ""})
    text = agent6._sec_results({"analyses": [run], "evidence": []}, "")
    assert "trust_av_1to7: b = 0.5" in text
    assert "R² = 0.5" in text


# ---------------------------------------------------------------------------
# 4. LLM failure visibility (sidebar "active" hid real endpoint failures)
# ---------------------------------------------------------------------------

class _FakeResp:
    def __init__(self, status_code=200, payload=None, text=""):
        self.status_code = status_code
        self._payload = payload
        self.text = text

    def json(self):
        if self._payload is None:
            raise ValueError("not json")
        return self._payload


def test_llm_failure_is_recorded_and_visible(monkeypatch):
    """A failed call records last_error; status() exposes it for the UI."""
    from app.core import llm as llm_mod
    monkeypatch.setenv("LLM_API_KEY", "sk-test-key")
    monkeypatch.setattr("requests.post", lambda *a, **k: (_ for _ in ()).throw(
        ConnectionError("Connection to token.sensenova.ai timed out.")))
    with pytest.raises(llm_mod.LLMError):
        llm_mod.complete("hello")
    err = llm_mod.last_error()
    assert err["message"] and "timed out" in err["message"]
    assert err["at"]
    assert "timed out" in llm_mod.status()["last_error"]


def test_llm_success_clears_last_error(monkeypatch):
    from app.core import llm as llm_mod
    monkeypatch.setenv("LLM_API_KEY", "sk-test-key")
    llm_mod._record_error("previous failure")
    monkeypatch.setattr("requests.post", lambda *a, **k: _FakeResp(
        200, {"choices": [{"message": {"content": "hello"}}]}))
    assert llm_mod.complete("hello") == "hello"
    assert llm_mod.last_error()["message"] is None
    assert llm_mod.status()["last_error"] is None


def test_llm_empty_response_records_error(monkeypatch):
    """Content-less 200 (observed live 2026-11-15) is recorded, not silent."""
    from app.core import llm as llm_mod
    monkeypatch.setenv("LLM_API_KEY", "sk-test-key")
    monkeypatch.setattr("requests.post", lambda *a, **k: _FakeResp(
        200, {"choices": [{"message": {}}]}))
    with pytest.raises(llm_mod.LLMError, match="empty text"):
        llm_mod.complete("hello")
    assert llm_mod.status()["last_error"] == "LLM returned empty text."


# ---------------------------------------------------------------------------
# 5. Paper source link derived from DOI
# ---------------------------------------------------------------------------

def test_manual_paper_gets_doi_source_link():
    """A manual upload with a DOI but no source_link gets a clickable
    doi.org link, so 'Open source' works on every paper card."""
    from app.services import paper_service
    db = _mem_db()
    p = paper_service.upsert_paper(db, {
        "doi": "10.1016/j.trf.2026.103785",
        "title": "Understanding electric motorcycle adoption in Pakistan",
        "authors": ["Pervez"], "journal": "Transportation Research Part F",
        "year": 2026, "source_api": "manual_upload",
        "source_link": None, "status": "pdf_acquired",
    })
    assert p.source_link == "https://doi.org/10.1016/j.trf.2026.103785"
    db.close()


def test_explicit_source_link_is_kept():
    from app.services import paper_service
    db = _mem_db()
    p = paper_service.upsert_paper(db, {
        "doi": "10.1016/j.trf.2026.103785",
        "title": "Some paper",
        "source_api": "semantic_scholar",
        "source_link": "https://www.sciencedirect.com/science/article/pii/X",
        "status": "metadata_only",
    })
    assert p.source_link.startswith("https://www.sciencedirect.com")
    db.close()


# ---------------------------------------------------------------------------
# 6. RAG assistant (floating chatbot): retrieval + honest fallback
# ---------------------------------------------------------------------------

def test_kb_loads_docs_and_faq():
    from app import assistant_kb
    kb = assistant_kb.get_kb()
    assert len(kb.chunks) > 20
    sources = {c["source"] for c in kb.chunks}
    assert "README.md" in sources
    assert "CLIENT-SESSION-CLICKPATH-CHEATSHEET.md" in sources
    assert "FAQ" in sources


def test_kb_retrieves_startup_docs():
    from app import assistant_kb
    hits = assistant_kb.get_kb().retrieve("how do I start the backend?", top_n=2)
    assert hits
    assert "uvicorn" in hits[0]["text"]


def test_kb_retrieves_agent5_docs():
    from app import assistant_kb
    hits = assistant_kb.get_kb().retrieve("what does Agent 5 analysis do with a CSV?", top_n=2)
    assert hits
    assert "CSV" in hits[0]["text"] or "analysis" in hits[0]["text"].lower()


def test_kb_retrieves_regenerate_faq_over_stale_plan():
    """The regenerate FAQ must outrank the Oct-13 plan doc, which still
    describes 'no regenerate button' as the problem statement."""
    from app import assistant_kb
    hits = assistant_kb.get_kb().retrieve("how do I regenerate a weak protocol?", top_n=2)
    assert hits
    assert hits[0]["source"] == "FAQ"
    assert "Regenerate" in hits[0]["text"]


def test_kb_empty_question_returns_nothing():
    from app import assistant_kb
    assert assistant_kb.get_kb().retrieve("", top_n=4) == []
    assert assistant_kb.get_kb().retrieve("   ", top_n=4) == []


def test_assistant_template_fallback_when_llm_off(monkeypatch):
    """No key -> template answer from the docs, says so honestly."""
    from app import assistant_kb
    monkeypatch.delenv("LLM_API_KEY", raising=False)
    out = assistant_kb.answer("how do I start the backend?")
    assert out["provenance"] == "template"
    assert "uvicorn" in out["answer"]
    assert "LLM is off" in out["answer"]
    assert out["sources"]


def test_assistant_uses_llm_when_configured(monkeypatch):
    from app import assistant_kb
    monkeypatch.setenv("LLM_API_KEY", "sk-test-key")
    monkeypatch.setattr("app.core.llm.complete",
                        lambda *a, **k: "Run uvicorn first, then Streamlit.")
    out = assistant_kb.answer("how do I start the backend?")
    assert out["provenance"] == "llm"
    assert "uvicorn" in out["answer"]


def test_assistant_llm_failure_falls_back_to_template(monkeypatch):
    from app import assistant_kb
    from app.core import llm as llm_mod
    monkeypatch.setenv("LLM_API_KEY", "sk-test-key")
    monkeypatch.setattr("app.core.llm.complete",
                        lambda *a, **k: (_ for _ in ()).throw(
                            llm_mod.LLMError("LLM request failed: timed out")))
    out = assistant_kb.answer("how do I start the backend?")
    assert out["provenance"] == "template"
    assert "did not respond" in out["answer"]
    assert "uvicorn" in out["answer"]


def test_assistant_screenshot_note_is_honest(monkeypatch):
    """A screenshot is never claimed to be read (text-only model)."""
    from app import assistant_kb
    monkeypatch.delenv("LLM_API_KEY", raising=False)
    out = assistant_kb.answer("what is wrong here?", screenshot_attached=True)
    assert "can't read screenshots" in out["answer"]
    assert "text-only" in out["answer"]


def test_assistant_endpoint_wiring(monkeypatch):
    """POST /assistant/chat calls the KB answer function."""
    from app.api.assistant_routes import assistant_chat, AssistantChatRequest
    from app import assistant_kb
    monkeypatch.setattr(assistant_kb, "answer",
                        lambda q, screenshot_attached=False,
                        screenshot_text=None, top_n=4: {
                            "answer": "stub", "provenance": "template",
                            "sources": [], "llm_note": None})
    out = assistant_chat(AssistantChatRequest(
        question="how do I start?", screenshot_attached=True))
    assert out["answer"] == "stub"


def test_assistant_endpoint_passes_ocr_text(monkeypatch):
    """The endpoint forwards OCR text to the answer function."""
    from app.api.assistant_routes import assistant_chat, AssistantChatRequest
    from app import assistant_kb
    seen = {}

    def fake_answer(q, screenshot_attached=False, screenshot_text=None,
                    top_n=4):
        seen.update(question=q, screenshot_text=screenshot_text)
        return {"answer": "stub", "provenance": "template",
                "sources": [], "llm_note": None}

    monkeypatch.setattr(assistant_kb, "answer", fake_answer)
    assistant_chat(AssistantChatRequest(
        question="what is wrong?", screenshot_attached=True,
        screenshot_text="Backend unreachable"))
    assert seen["screenshot_text"] == "Backend unreachable"


# ---------------------------------------------------------------------------
# 7. Screenshot OCR chain (alternative to SenseNova vision)
# ---------------------------------------------------------------------------

def _sample_screenshot_png(lines, size=(1100, 320)):
    """Render text lines into a PNG (bytes) like a screenshot snippet."""
    pytest.importorskip("PIL")
    from PIL import Image, ImageDraw, ImageFont
    img = Image.new("RGB", size, "white")
    draw = ImageDraw.Draw(img)
    try:
        font = ImageFont.load_default(size=34)
    except TypeError:
        font = ImageFont.load_default()
    y = 30
    for line in lines:
        draw.text((30, y), line, fill="black", font=font)
        y += 55
    import io
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def test_ocr_reads_sample_screenshot():
    """Real OCR on a generated screenshot: the words must come back."""
    import shutil
    if shutil.which("tesseract") is None:
        pytest.skip("tesseract binary not installed here")
    from app.screenshot_ocr import read_screenshot_text
    png = _sample_screenshot_png([
        "Backend unreachable",
        "start it with: uvicorn app.main:app",
    ])
    text, note = read_screenshot_text(png)
    assert note is None, note
    assert "Backend" in text and "unreachable" in text
    assert "uvicorn" in text


def test_ocr_blank_image_returns_no_text_note():
    import shutil
    if shutil.which("tesseract") is None:
        pytest.skip("tesseract binary not installed here")
    from app.screenshot_ocr import read_screenshot_text
    pytest.importorskip("PIL")
    from PIL import Image
    import io
    buf = io.BytesIO()
    Image.new("RGB", (800, 400), "white").save(buf, format="PNG")
    text, note = read_screenshot_text(buf.getvalue())
    assert text is None
    assert "No text found" in note


def test_ocr_success_path_with_fake_engine(monkeypatch):
    """Full success path with a fake OCR engine (this Linux VM has no
    tesseract binary): cleaning, truncation, note=None."""
    pytest.importorskip("pytesseract")
    import pytesseract
    from app import screenshot_ocr
    monkeypatch.setattr(screenshot_ocr, "_find_tesseract",
                        lambda: "/usr/bin/tesseract")
    monkeypatch.setattr(pytesseract, "image_to_string",
                        lambda *a, **k: "  Backend   unreachable\n"
                                        "start it with uvicorn  ")
    png = _sample_screenshot_png(["Backend unreachable"])
    text, note = screenshot_ocr.read_screenshot_text(png)
    assert note is None
    assert text == "Backend unreachable start it with uvicorn"


def test_ocr_missing_binary_returns_install_hint(monkeypatch):
    """No binary on PATH or in the install folders -> install hint, no crash."""
    from app import screenshot_ocr
    monkeypatch.setattr(screenshot_ocr, "_find_tesseract", lambda: None)
    png = _sample_screenshot_png(["Backend unreachable"])
    text, note = screenshot_ocr.read_screenshot_text(png)
    assert text is None
    assert "winget install UB-Mannheim.TesseractOCR" in note


def test_ocr_tesseract_error_returns_install_hint(monkeypatch):
    """Binary found but the engine itself reports missing -> same hint."""
    pytest.importorskip("pytesseract")
    import pytesseract
    from app import screenshot_ocr
    monkeypatch.setattr(screenshot_ocr, "_find_tesseract",
                        lambda: "/usr/bin/tesseract")
    monkeypatch.setattr(
        pytesseract, "image_to_string",
        lambda *a, **k: (_ for _ in ()).throw(
            pytesseract.pytesseract.TesseractNotFoundError()))
    png = _sample_screenshot_png(["Backend unreachable"])
    text, note = screenshot_ocr.read_screenshot_text(png)
    assert text is None
    assert "winget install UB-Mannheim.TesseractOCR" in note


def test_find_tesseract_prefers_path(monkeypatch):
    import shutil
    from app import screenshot_ocr
    monkeypatch.setattr(shutil, "which", lambda name: "/usr/bin/tesseract")
    assert screenshot_ocr._find_tesseract() == "/usr/bin/tesseract"


def test_find_tesseract_windows_install_folder(monkeypatch):
    """Installer ran without 'Add to PATH': standard folder is found."""
    import os
    import shutil
    from app import screenshot_ocr
    monkeypatch.setattr(shutil, "which", lambda name: None)
    monkeypatch.setattr(os, "name", "nt")
    monkeypatch.setattr(os.path, "exists",
                        lambda p: p == r"C:\Program Files\Tesseract-OCR\tesseract.exe")
    assert (screenshot_ocr._find_tesseract()
            == r"C:\Program Files\Tesseract-OCR\tesseract.exe")


def test_ocr_missing_library_message(monkeypatch):
    """pytesseract/Pillow not installed -> pip hint, never a crash."""
    import builtins
    from app import screenshot_ocr
    real_import = builtins.__import__

    def fake_import(name, *args, **kwargs):
        if name in ("pytesseract", "PIL"):
            raise ImportError(f"No module named {name!r}")
        return real_import(name, *args, **kwargs)

    monkeypatch.setattr(builtins, "__import__", fake_import)
    text, note = screenshot_ocr.read_screenshot_text(b"not-an-image")
    assert text is None
    assert "pip install pytesseract Pillow" in note


def test_assistant_uses_ocr_text_in_prompt(monkeypatch):
    """OCR text is passed to the LLM alongside RAG context."""
    from app import assistant_kb
    monkeypatch.setenv("LLM_API_KEY", "sk-test-key")
    seen = {}

    def fake_complete(prompt, system=None, max_tokens=None, temperature=0.4):
        seen["prompt"] = prompt
        return "Restart the backend with uvicorn."

    monkeypatch.setattr("app.core.llm.complete", fake_complete)
    out = assistant_kb.answer("what is wrong?", screenshot_attached=True,
                              screenshot_text="Backend unreachable")
    assert out["provenance"] == "llm"
    assert "Backend unreachable" in seen["prompt"]
    assert "TEXT READ FROM THE USER'S SCREENSHOT" in seen["prompt"]


def test_assistant_ocr_note_is_honest(monkeypatch):
    """With OCR text the answer says words-only, not 'can't read'."""
    from app import assistant_kb
    monkeypatch.delenv("LLM_API_KEY", raising=False)
    out = assistant_kb.answer("what is wrong?", screenshot_attached=True,
                              screenshot_text="Backend unreachable",
                              screenshot_method="ocr")
    assert "local OCR" in out["answer"]
    assert "not the layout" in out["answer"]
    assert "can't read screenshots" not in out["answer"]


def test_assistant_no_ocr_text_still_asks_for_text(monkeypatch):
    """Screenshot attached but OCR read nothing -> ask for pasted text."""
    from app import assistant_kb
    monkeypatch.delenv("LLM_API_KEY", raising=False)
    out = assistant_kb.answer("what is wrong here?", screenshot_attached=True)
    assert "can't read screenshots" in out["answer"]
    assert "paste the error" in out["answer"]


def test_assistant_retrieval_uses_ocr_text(monkeypatch):
    """Error words from the screenshot steer retrieval to troubleshooting."""
    from app import assistant_kb
    monkeypatch.delenv("LLM_API_KEY", raising=False)
    out = assistant_kb.answer("what is wrong?", screenshot_attached=True,
                              screenshot_text="Backend unreachable start it "
                                              "with uvicorn")
    assert any("uvicorn" in s.lower() or "backend unreachable" in s.lower()
               for s in out["sources"]) or "uvicorn" in out["answer"].lower()


# ---------------------------------------------------------------------------
# 8. SenseNova vision-first screenshot chain (Round 5f)
# ---------------------------------------------------------------------------

def test_complete_with_image_sends_image_url(monkeypatch):
    """Vision call sends OpenAI-compatible image_url content (Base64)."""
    from app.core import llm as llm_mod
    monkeypatch.setenv("LLM_API_KEY", "sk-test-key")
    monkeypatch.setenv("LLM_MODEL", "sensenova-6.8-flash-lite")
    seen = {}

    def fake_post(url, headers=None, json=None, timeout=None):
        seen["json"] = json
        return _FakeResp(200, {"choices": [{"message": {"content": "Backend unreachable error"}}]})

    monkeypatch.setattr("requests.post", fake_post)
    png = _sample_screenshot_png(["Backend unreachable"])
    out = llm_mod.complete_with_image("What is shown?", png)
    assert out == "Backend unreachable error"
    content = seen["json"]["messages"][0]["content"]
    assert content[0] == {"type": "text", "text": "What is shown?"}
    assert content[1]["type"] == "image_url"
    assert content[1]["image_url"]["url"].startswith("data:image/jpeg;base64,")
    assert seen["json"]["model"] == "sensenova-6.8-flash-lite"


def test_complete_with_image_failure_raises(monkeypatch):
    from app.core import llm as llm_mod
    monkeypatch.setenv("LLM_API_KEY", "sk-test-key")
    monkeypatch.setattr("requests.post",
                        lambda *a, **k: _FakeResp(400, None, "bad request"))
    with pytest.raises(llm_mod.LLMError, match="LLM HTTP 400"):
        llm_mod.complete_with_image("What is shown?",
                                    _sample_screenshot_png(["x"]))


def test_prepare_image_downscales():
    from app.core import llm as llm_mod
    import base64
    import io
    pytest.importorskip("PIL")
    from PIL import Image
    buf = io.BytesIO()
    Image.new("RGB", (3000, 2000), "white").save(buf, format="PNG")
    uri = llm_mod._prepare_image_b64(buf.getvalue())
    assert uri.startswith("data:image/jpeg;base64,")
    raw = base64.b64decode(uri.split(",", 1)[1])
    assert max(Image.open(io.BytesIO(raw)).size) <= 1568


def test_assistant_vision_note(monkeypatch):
    """Vision-read screenshots get the vision note, not the OCR note."""
    from app import assistant_kb
    monkeypatch.setenv("LLM_API_KEY", "sk-test-key")
    monkeypatch.setattr("app.core.llm.complete",
                        lambda *a, **k: "Restart the backend.")
    out = assistant_kb.answer("what is wrong?", screenshot_attached=True,
                              screenshot_text="Backend unreachable — error dialog",
                              screenshot_method="sensenova-vision")
    assert out["provenance"] == "llm"
    assert "SenseNova vision" in out["answer"]
    assert out["screenshot_method"] == "sensenova-vision"


def _chat_image_client():
    from fastapi.testclient import TestClient
    from app.main import app
    return TestClient(app)


def test_chat_image_vision_success(monkeypatch):
    from app.core import llm as llm_mod
    monkeypatch.setattr(llm_mod, "is_configured", lambda: True)
    monkeypatch.setattr(llm_mod, "complete_with_image",
                        lambda prompt, image_bytes, **k:
                        "Backend unreachable — the backend is not running.")
    monkeypatch.setattr(llm_mod, "complete",
                        lambda *a, **k: "Restart the backend with uvicorn.")
    c = _chat_image_client()
    png = _sample_screenshot_png(["Backend unreachable"])
    r = c.post("/api/assistant/chat-image",
               files={"file": ("shot.png", png, "image/png")},
               data={"question": "what is wrong?"})
    assert r.status_code == 200, r.text
    d = r.json()
    assert d["screenshot_method"] == "sensenova-vision"
    assert "SenseNova vision" in d["answer"]
    assert "Backend unreachable" in d["screenshot_text"]


def test_chat_image_vision_fails_falls_back_to_ocr(monkeypatch):
    """Vision 400 -> OCR automatically, no user action."""
    from app.core import llm as llm_mod
    from app.api import assistant_routes
    monkeypatch.setattr(llm_mod, "is_configured", lambda: True)
    monkeypatch.setattr(llm_mod, "complete_with_image",
                        lambda *a, **k: (_ for _ in ()).throw(
                            llm_mod.LLMError("LLM HTTP 400: images unsupported")))
    monkeypatch.setattr(assistant_routes, "read_screenshot_text",
                        lambda b: ("Backend unreachable", None))
    monkeypatch.setattr(llm_mod, "complete",
                        lambda *a, **k: "Restart the backend.")
    c = _chat_image_client()
    r = c.post("/api/assistant/chat-image",
               files={"file": ("shot.png", _sample_screenshot_png(["x"]),
                               "image/png")},
               data={"question": "what is wrong?"})
    assert r.status_code == 200, r.text
    d = r.json()
    assert d["screenshot_method"] == "ocr"
    assert "local OCR" in d["answer"]


def test_chat_image_both_fail_reports_none(monkeypatch):
    from app.core import llm as llm_mod
    from app.api import assistant_routes
    monkeypatch.setattr(llm_mod, "is_configured", lambda: True)
    monkeypatch.setattr(llm_mod, "complete_with_image",
                        lambda *a, **k: (_ for _ in ()).throw(
                            llm_mod.LLMError("LLM request failed: timed out")))
    monkeypatch.setattr(assistant_routes, "read_screenshot_text",
                        lambda b: (None, "No text found in this screenshot"))
    monkeypatch.setattr(llm_mod, "complete",
                        lambda *a, **k: "Paste the error text.")
    c = _chat_image_client()
    r = c.post("/api/assistant/chat-image",
               files={"file": ("shot.png", _sample_screenshot_png(["x"]),
                               "image/png")},
               data={"question": "what is wrong?"})
    d = r.json()
    assert d["screenshot_method"] == "none"
    assert "can't read screenshots" in d["answer"]


def test_chat_image_no_key_skips_vision(monkeypatch):
    """Without a key, vision is never attempted — straight to OCR."""
    from app.core import llm as llm_mod
    from app.api import assistant_routes
    monkeypatch.setattr(llm_mod, "is_configured", lambda: False)
    monkeypatch.delenv("LLM_API_KEY", raising=False)

    def boom(*a, **k):
        raise AssertionError("vision must not be attempted without a key")

    monkeypatch.setattr(llm_mod, "complete_with_image", boom)
    monkeypatch.setattr(assistant_routes, "read_screenshot_text",
                        lambda b: ("Backend unreachable", None))
    c = _chat_image_client()
    r = c.post("/api/assistant/chat-image",
               files={"file": ("shot.png", _sample_screenshot_png(["x"]),
                               "image/png")},
               data={"question": "what is wrong?"})
    assert r.status_code == 200, r.text
    assert r.json()["screenshot_method"] == "ocr"


def test_chat_image_rejects_non_image():
    c = _chat_image_client()
    r = c.post("/api/assistant/chat-image",
               files={"file": ("notes.txt", b"hello", "text/plain")},
               data={"question": "what?"})
    assert r.status_code == 400


# ---------------------------------------------------------------------------
# 9. Vision failure reason surfaces (Round 5g) — the user saw "read via
#    OCR" with no reason WHY vision failed. The response now carries
#    vision_error and the UI shows it under the method caption.
# ---------------------------------------------------------------------------

def test_extract_text_joins_list_content():
    """Some OpenAI-compatible providers return vision replies as a LIST
    of content parts — that used to read as '' and fail every vision
    call with 'empty text' even when the model had answered."""
    from app.core import llm as llm_mod
    data = {"choices": [{"message": {"content": [
        {"type": "text", "text": "Backend "},
        {"type": "text", "text": "unreachable"},
    ]}}]}
    assert llm_mod._extract_text(data) == "Backend unreachable"
    assert llm_mod._extract_text(
        {"choices": [{"message": {"content": "plain string"}}]}) == \
        "plain string"
    assert llm_mod._extract_text({"choices": [{"message": {}}]}) == ""


def test_chat_timeout_message_is_short(monkeypatch):
    """A timeout must read as one short sentence, not a connection-pool
    traceback with the useful bit buried at the end."""
    import requests
    from app.core import llm as llm_mod
    monkeypatch.setenv("LLM_API_KEY", "sk-test-key")

    def boom(*a, **k):
        raise requests.exceptions.ConnectTimeout(
            "HTTPSConnectionPool(host='token.sensenova.ai', port=443): "
            "Max retries exceeded (Caused by ConnectTimeoutError(... "
            "'Connection to token.sensenova.ai timed out.'))")

    monkeypatch.setattr("requests.post", boom)
    with pytest.raises(llm_mod.LLMError) as excinfo:
        llm_mod.complete("hello")
    assert "timed out after 90s" in str(excinfo.value)
    assert "HTTPSConnectionPool" not in str(excinfo.value)


def _chat_image_with_vision_error(monkeypatch, vision_exc):
    """POST /assistant/chat-image with vision raising vision_exc and OCR
    returning text. Returns the response JSON."""
    from app.core import llm as llm_mod
    from app.api import assistant_routes
    monkeypatch.setattr(llm_mod, "is_configured", lambda: True)
    monkeypatch.setattr(llm_mod, "complete_with_image",
                        lambda *a, **k: (_ for _ in ()).throw(vision_exc))
    monkeypatch.setattr(assistant_routes, "read_screenshot_text",
                        lambda b: ("Backend unreachable", None))
    monkeypatch.setattr(llm_mod, "complete",
                        lambda *a, **k: "Restart the backend.")
    c = _chat_image_client()
    r = c.post("/api/assistant/chat-image",
               files={"file": ("shot.png", _sample_screenshot_png(["x"]),
                               "image/png")},
               data={"question": "what is wrong?"})
    assert r.status_code == 200, r.text
    return r.json()


def test_chat_image_vision_400_reason_surfaces(monkeypatch):
    """Vision HTTP 400 -> OCR, and the reason names the 400."""
    from app.core import llm as llm_mod
    d = _chat_image_with_vision_error(
        monkeypatch,
        llm_mod.LLMError('LLM HTTP 400: {"error": "images unsupported"}'))
    assert d["screenshot_method"] == "ocr"
    assert d["vision_error"] is not None
    assert "400" in d["vision_error"]
    assert "images unsupported" in d["vision_error"]


def test_chat_image_vision_timeout_reason_surfaces(monkeypatch):
    from app.core import llm as llm_mod
    d = _chat_image_with_vision_error(
        monkeypatch, llm_mod.LLMError("LLM request timed out after 90s"))
    assert d["screenshot_method"] == "ocr"
    assert d["vision_error"] is not None
    assert "timed out" in d["vision_error"]


def test_chat_image_both_fail_reason_surfaces(monkeypatch):
    """Vision fails AND OCR finds nothing -> method 'none', reason kept."""
    from app.core import llm as llm_mod
    from app.api import assistant_routes
    monkeypatch.setattr(llm_mod, "is_configured", lambda: True)
    monkeypatch.setattr(llm_mod, "complete_with_image",
                        lambda *a, **k: (_ for _ in ()).throw(
                            llm_mod.LLMError("LLM HTTP 400: bad request")))
    monkeypatch.setattr(assistant_routes, "read_screenshot_text",
                        lambda b: (None, "No text found in this screenshot"))
    monkeypatch.setattr(llm_mod, "complete",
                        lambda *a, **k: "Paste the error text.")
    c = _chat_image_client()
    r = c.post("/api/assistant/chat-image",
               files={"file": ("shot.png", _sample_screenshot_png(["x"]),
                               "image/png")},
               data={"question": "what is wrong?"})
    d = r.json()
    assert d["screenshot_method"] == "none"
    assert d["vision_error"] is not None
    assert "400" in d["vision_error"]


def test_chat_image_no_key_vision_error(monkeypatch):
    """Without a key, vision is skipped — and the reason says so."""
    from app.core import llm as llm_mod
    from app.api import assistant_routes
    monkeypatch.setattr(llm_mod, "is_configured", lambda: False)
    monkeypatch.delenv("LLM_API_KEY", raising=False)
    monkeypatch.setattr(assistant_routes, "read_screenshot_text",
                        lambda b: ("Backend unreachable", None))
    c = _chat_image_client()
    r = c.post("/api/assistant/chat-image",
               files={"file": ("shot.png", _sample_screenshot_png(["x"]),
                               "image/png")},
               data={"question": "what is wrong?"})
    d = r.json()
    assert d["screenshot_method"] == "ocr"
    assert d["vision_error"] is not None
    assert "not configured" in d["vision_error"]


def test_chat_image_vision_success_vision_error_none(monkeypatch):
    """Vision worked -> vision_error is None (nothing to explain)."""
    from app.core import llm as llm_mod
    monkeypatch.setattr(llm_mod, "is_configured", lambda: True)
    monkeypatch.setattr(llm_mod, "complete_with_image",
                        lambda prompt, image_bytes, **k:
                        "Backend unreachable — the backend is not running.")
    monkeypatch.setattr(llm_mod, "complete",
                        lambda *a, **k: "Restart the backend with uvicorn.")
    c = _chat_image_client()
    r = c.post("/api/assistant/chat-image",
               files={"file": ("shot.png", _sample_screenshot_png(
                   ["Backend unreachable"]), "image/png")},
               data={"question": "what is wrong?"})
    d = r.json()
    assert d["screenshot_method"] == "sensenova-vision"
    assert d["vision_error"] is None


def test_short_reason_never_leaks_secrets():
    """Reason sanitiser collapses whitespace and truncates — and the
    only inputs are status/error text, never the API key."""
    from app.api.assistant_routes import _short_reason
    assert _short_reason(Exception("line1\n  line2\tline3")) == \
        "line1 line2 line3"
    long = "x" * 500
    assert _short_reason(Exception(long)).endswith(" …")
    assert len(_short_reason(Exception(long))) <= 242
