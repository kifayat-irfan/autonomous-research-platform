"""Tests for the automatic tone-learning loop (Round 5k).

Promised feature that was MISSING: `build_style_profile()` quantified tone
and `_style_hint()` steered every manuscript section, but the profile was
static — written only through the explicit POST /writing/style-profile
endpoint. Nothing updated it automatically.

Fixes:
  1. Papers added to a project's bank refresh the stored profile
     (trigger "papers_added", cooldown-guarded so a bulk upload pays for
     at most one recompute per burst; the UI also fires one trailing
     rebuild at the end of a batch).
  2. Approving a manuscript folds its text into the profile
     (trigger "manuscript_approved") — approved text is the strongest
     tone signal.
  3. Every save is a version (Agent 8 decision, type "style_profile"):
     history records trigger + counts + key numbers; newest wins, so
     drafting always uses the LATEST profile (including a fallback in
     draft_manuscript when the caller passes none).
  4. A bad/empty recompute never wipes a good profile (corpus-size gate
     + sanity gate + never-raises refresh).
"""
import json
import sys
from pathlib import Path

import pytest
from fastapi import HTTPException

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from app.agents import agent6_writing as agent6  # noqa: E402
from app.agents import agent8_memory as agent8  # noqa: E402
from app.api.writing_routes import (  # noqa: E402
    get_style_profile,
    rebuild_style_profile,
)
from app.models.schemas import Manuscript, Paper, Project  # noqa: E402

UI_PATH = ROOT / "ui" / "app.py"
DISCOVERY_ROUTES = ROOT / "app" / "api" / "discovery_routes.py"

# 20 + 21 + 22 = 63 words per 3-sentence block; x5 = 315 words, 15 sentences.
SENT_A = ("Moreover, the results suggest that trust in automation may "
          "influence acceptance intention among vulnerable road users in "
          "urban traffic environments.")
SENT_B = ("However, perceived risk was measured with validated scales and "
          "the observed effects were collected across several independent "
          "samples in the study.")
SENT_C = ("Therefore, the analysis indicates that familiarity potentially "
          "increases trust while the reported associations remain "
          "consistent with earlier theoretical expectations in transport "
          "research.")
ABSTRACT = " ".join([SENT_A, SENT_B, SENT_C] * 5)

# 27 words per sentence; x12 = 324 words, 12 sentences -> avg 27.0.
LONG_SENT = ("Furthermore, the empirical evidence demonstrates that "
             "autonomous vehicle acceptance depends substantially on "
             "calibrated trust, perceived risk, prior familiarity, and "
             "transparent system behaviour in complex urban environments "
             "today.")
LONG_ABSTRACT = " ".join([LONG_SENT] * 12)


def _mem_db():
    from sqlalchemy import create_engine
    from sqlalchemy.orm import sessionmaker
    from app.models.schemas import Base
    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(engine)
    return sessionmaker(bind=engine)()


def _project(db, pid, name="P"):
    db.add(Project(id=pid, name=name))
    db.commit()


def _paper(db, pid, project_id, abstract=ABSTRACT):
    db.add(Paper(id=pid, title="T", abstract=abstract,
                 project_id=project_id))
    db.commit()


def _manuscript(db, mid, project_id, status="pending"):
    sections = {"abstract": " ".join([SENT_A] * 12),
                "introduction": " ".join([SENT_B] * 12)}
    ms = Manuscript(id=mid, project_id=project_id, title="M",
                    sections=json.dumps(sections),
                    approval_status=status)
    db.add(ms)
    db.commit()
    return ms


# ---------------------------------------------------------------------------
# 1. Profile updates after paper add
# ---------------------------------------------------------------------------

def test_refresh_after_paper_add_saves_versioned_profile():
    db = _mem_db()
    _project(db, "p1", "P1")
    _paper(db, "paper1", "p1")
    details = agent6.refresh_style_profile(db, "p1", "papers_added")
    assert details is not None
    assert details["trigger"] == "papers_added"
    assert details["n_papers"] == 1
    assert details["n_approved_manuscripts"] == 0
    assert details["n_texts"] == 1
    # 315 words / 15 sentences -> 21.0; 10 passives, 20 hedges.
    assert details["avg_sentence_length_words"] == pytest.approx(21.0)
    assert details["passive_constructions_per_1000w"] == pytest.approx(31.7)
    assert details["hedging_per_1000w"] == pytest.approx(63.5)
    assert details["first_person_per_1000w"] == 0.0
    assert details["favored_connectors"] == {
        "Moreover": 5, "However": 5, "Therefore": 5}
    latest = agent8.get_latest_decision(db, "p1", "style_profile")
    assert latest is not None
    assert latest["details"]["trigger"] == "papers_added"


def test_refresh_cooldown_skips_burst_but_manual_still_runs():
    db = _mem_db()
    _project(db, "pc", "PC")
    _paper(db, "paper1", "pc")
    assert agent6.refresh_style_profile(db, "pc", "papers_added") is not None
    # Immediate second papers_added refresh is skipped (cooldown).
    assert agent6.refresh_style_profile(db, "pc", "papers_added") is None
    # A manual rebuild is not cooldown-guarded.
    assert agent6.refresh_style_profile(db, "pc", "manual") is not None
    hist = agent6.get_style_profile_with_history(db, "pc")
    assert hist["version"] == 2
    assert [h["trigger"] for h in hist["history"]] == [
        "manual", "papers_added"]


# ---------------------------------------------------------------------------
# 2. Profile updates after manuscript approval
# ---------------------------------------------------------------------------

def test_manuscript_approval_folds_text_into_profile():
    db = _mem_db()
    _project(db, "p2", "P2")
    _paper(db, "paper1", "p2")
    assert agent6.refresh_style_profile(db, "p2", "papers_added") is not None
    ms = _manuscript(db, "ms1", "p2")
    agent6.review_manuscript(db, "ms1", True)
    hist = agent6.get_style_profile_with_history(db, "p2")
    assert hist["version"] == 2
    assert hist["trigger"] == "manuscript_approved"
    assert hist["n_approved_manuscripts"] == 1
    assert hist["n_papers"] == 1
    assert hist["n_texts"] == 2  # paper abstract + approved manuscript
    assert [h["trigger"] for h in hist["history"]] == [
        "manuscript_approved", "papers_added"]
    assert [h["version"] for h in hist["history"]] == [2, 1]


def test_manuscript_rejection_does_not_refresh_profile():
    db = _mem_db()
    _project(db, "p3", "P3")
    _paper(db, "paper1", "p3")
    assert agent6.refresh_style_profile(db, "p3", "papers_added") is not None
    _manuscript(db, "ms1", "p3")
    agent6.review_manuscript(db, "ms1", False)
    hist = agent6.get_style_profile_with_history(db, "p3")
    assert hist["version"] == 1
    assert hist["trigger"] == "papers_added"


# ---------------------------------------------------------------------------
# 3. History records triggers; drafting uses the latest profile
# ---------------------------------------------------------------------------

def test_history_records_manual_and_auto_versions():
    db = _mem_db()
    _project(db, "p4", "P4")
    _paper(db, "paper1", "p4")
    # A pre-5k manual save carries no trigger metadata -> "manual".
    prof = agent6.build_style_profile([ABSTRACT])
    agent8.save_project_decision(db, "p4", "style_profile", prof,
                                 user_approved=True)
    agent6.refresh_style_profile(db, "p4", "papers_added")
    ms = _manuscript(db, "ms1", "p4")
    agent6.review_manuscript(db, "ms1", True)
    hist = agent6.get_style_profile_with_history(db, "p4")
    assert hist["version"] == 3
    assert [h["trigger"] for h in hist["history"]] == [
        "manuscript_approved", "papers_added", "manual"]
    assert [h["version"] for h in hist["history"]] == [3, 2, 1]
    for h in hist["history"]:
        assert h["avg_sentence_length_words"] is not None
        assert h["created_at"]


def test_drafting_uses_latest_profile_when_none_passed():
    db = _mem_db()
    _project(db, "p5", "P5")
    _paper(db, "paper1", "p5", abstract=LONG_ABSTRACT)
    agent6.refresh_style_profile(db, "p5", "papers_added")
    out = agent6.draft_manuscript(db, "p5", sections=["abstract"])
    assert out["style_profile"]["avg_sentence_length_words"] == pytest.approx(
        27.0)
    assert "Style guidance" in out["sections"]["abstract"]
    assert "27 words per sentence" in out["sections"]["abstract"]


def test_draft_without_any_profile_still_works():
    db = _mem_db()
    _project(db, "p6", "P6")
    out = agent6.draft_manuscript(db, "p6", sections=["abstract"])
    assert out["sections"]["abstract"]
    assert out["style_profile"].get("avg_sentence_length_words") is None


# ---------------------------------------------------------------------------
# 4. A failed/empty update keeps the old profile
# ---------------------------------------------------------------------------

def test_empty_project_refresh_keeps_nothing_and_raises_nothing():
    db = _mem_db()
    _project(db, "p7", "P7")
    assert agent6.refresh_style_profile(db, "p7", "manual") is None
    hist = agent6.get_style_profile_with_history(db, "p7")
    assert hist["version"] == 0
    assert hist["profile"] is None
    assert hist["history"] == []


def test_too_small_corpus_does_not_wipe_good_profile():
    db = _mem_db()
    _project(db, "p8", "P8")
    _paper(db, "paper1", "p8")
    good = agent6.refresh_style_profile(db, "p8", "papers_added")
    assert good is not None
    # Shrink the corpus below the minimum, then refresh again.
    from sqlalchemy import delete
    db.execute(delete(Paper))
    db.commit()
    assert agent6.refresh_style_profile(db, "p8", "manual") is None
    latest = agent8.get_latest_decision(db, "p8", "style_profile")
    assert latest["details"]["avg_sentence_length_words"] == pytest.approx(
        21.0)
    hist = agent6.get_style_profile_with_history(db, "p8")
    assert hist["version"] == 1


def test_refresh_unknown_project_never_raises():
    db = _mem_db()
    assert agent6.refresh_style_profile(db, "nope", "manual") is None


def test_profile_sanity_gate():
    assert agent6._profile_is_sane({
        "avg_sentence_length_words": 21.0,
        "passive_constructions_per_1000w": 31.7,
        "hedging_per_1000w": 63.5, "first_person_per_1000w": 0.0,
        "n_texts": 1})
    assert not agent6._profile_is_sane({
        "avg_sentence_length_words": 200.0,
        "passive_constructions_per_1000w": 1.0,
        "hedging_per_1000w": 1.0, "first_person_per_1000w": 0.0,
        "n_texts": 1})
    assert not agent6._profile_is_sane({
        "avg_sentence_length_words": 21.0,
        "passive_constructions_per_1000w": -5.0,
        "hedging_per_1000w": 1.0, "first_person_per_1000w": 0.0,
        "n_texts": 1})
    assert not agent6._profile_is_sane({"n_texts": 0})


# ---------------------------------------------------------------------------
# 5. Route functions (GET current + history, POST rebuild)
# ---------------------------------------------------------------------------

def test_style_profile_routes():
    db = _mem_db()
    _project(db, "p9", "P9")
    _paper(db, "paper1", "p9")
    agent6.refresh_style_profile(db, "p9", "papers_added")
    payload = get_style_profile("p9", db)
    assert payload["project_id"] == "p9"
    assert payload["version"] == 1
    assert payload["trigger"] == "papers_added"
    assert payload["profile"]["avg_sentence_length_words"] == pytest.approx(
        21.0)
    assert len(payload["history"]) == 1
    rebuilt = rebuild_style_profile("p9", db)
    assert rebuilt["version"] == 2
    assert rebuilt["trigger"] == "manual"


def test_rebuild_routes_reject_bad_state():
    db = _mem_db()
    with pytest.raises(HTTPException) as exc:
        rebuild_style_profile("ghost", db)
    assert exc.value.status_code == 404
    _project(db, "p10", "P10")
    with pytest.raises(HTTPException) as exc:
        rebuild_style_profile("p10", db)
    assert exc.value.status_code == 400
    payload = get_style_profile("p10", db)
    assert payload["profile"] is None
    assert payload["version"] == 0


# ---------------------------------------------------------------------------
# 6. Wiring: triggers exist in the routes and the UI
# ---------------------------------------------------------------------------

def test_paper_add_route_triggers_refresh():
    src = DISCOVERY_ROUTES.read_text()
    assert 'refresh_style_profile(db, project_id, "papers_added")' in src


def test_writing_routes_expose_profile_endpoints():
    src = (ROOT / "app" / "api" / "writing_routes.py").read_text()
    assert '"/style-profile/{project_id}"' in src
    assert '"/style-profile/{project_id}/rebuild"' in src
    assert "get_style_profile_with_history" in src


def test_ui_shows_profile_history_and_rebuild():
    src = UI_PATH.read_text()
    assert "/writing/style-profile/" in src
    assert "Version history" in src
    assert "Rebuild style profile from project papers" in src
    assert "/rebuild" in src
    assert '"trigger": "manual"' in src
