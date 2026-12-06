"""Tests for the Round 5j manuscript-quality fixes (2026-12-06).

Live defects in the delivered manuscript (manuscript_f2d2774d_10_oulj.docx):
  1. Discussion contradicted Results: 'the absence of reported regression
     coefficients ... means the mechanism remains unquantified' — in the
     same manuscript whose Results reported trust b=0.9496, p=0,
     R²=0.7736. Cause: the LLM brief carried str(results)[:500], which
     for full_suite is outcome + descriptive table — the regression never
     reached the model.
  2. Introduction/Methods/Discussion ended mid-sentence (provider-side
     cut stored verbatim, no completeness check).
  3. Evidence citations read 'source-unknown#page=N'; titles cut mid-word
     at 70 chars; one Results bullet was only a bare citation
     ('Chiu, Y.-C., & Tzeng, G.-H. (1999).').
  4. Abstract said '20 extracted evidence items' — the .limit(20) fetch,
     not the project total (44 in the audit).
  5. p-values printed literally as 'p = 0'.
  6. advance_to_design re-attempt would create duplicate protocol rows
     (left open by Round 5i for lack of a design decision).
"""
import json
import sys
from pathlib import Path
from types import SimpleNamespace

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from app.agents import agent2_extraction as agent2  # noqa: E402
from app.agents import agent6_writing as agent6  # noqa: E402
from app.agents.supervisor import Supervisor  # noqa: E402

LONG_TITLE = ("Understanding electric motorcycle adoption in Pakistan: "
              "An extended generalized Bass model approach")
AUTHORS_JSON = json.dumps(["Pervez", "Nguyen-Phuoc", "Lee"])

FULL_SUITE_RESULTS = {
    "outcome": "acceptance_intention_1to7",
    "predictors": ["age", "av_familiarity_1to5", "trust_av_1to7",
                   "perceived_risk_1to7"],
    "descriptive": {
        "table": {
            "trust_av_1to7": {"mean": 4.68, "std": 1.16},
            "perceived_risk_1to7": {"mean": 3.36, "std": 1.38},
            "acceptance_intention_1to7": {"mean": 4.59, "std": 1.26},
        },
        "n": 220,
    },
    "correlations": {
        "trust_av_1to7 ~ acceptance_intention_1to7": {
            "r": 0.8785, "p": 6.99e-72, "n": 220, "significant_05": True},
        "trust_av_1to7 ~ perceived_risk_1to7": {
            "r": -0.8308, "p": 2.18e-57, "n": 220, "significant_05": True},
        "age ~ acceptance_intention_1to7": {
            "r": 0.0577, "p": 0.394, "n": 220, "significant_05": False},
    },
    "regression": {
        "coefficients": [
            {"term": "(Intercept)", "estimate": -0.0594, "se": 0.4702,
             "p": 0.8996, "significant_05": False},
            {"term": "age", "estimate": -0.0001, "se": 0.0029,
             "p": 0.985, "significant_05": False},
            {"term": "av_familiarity_1to5", "estimate": 0.0434,
             "se": 0.0359, "p": 0.229, "significant_05": False},
            {"term": "trust_av_1to7", "estimate": 0.9496, "se": 0.0709,
             "p": 0.0, "significant_05": True},
            {"term": "perceived_risk_1to7", "estimate": 0.0212,
             "se": 0.0537, "p": 0.694, "significant_05": False},
        ],
        "r_squared": 0.7736, "n": 220,
    },
}


def _mem_db():
    from sqlalchemy import create_engine
    from sqlalchemy.orm import sessionmaker
    from app.models.schemas import Base
    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(engine)
    return sessionmaker(bind=engine)()


def _no_llm(monkeypatch):
    monkeypatch.setattr("app.core.llm.is_configured", lambda: False)


def _gap_ns():
    return SimpleNamespace(
        gap_statement="Atheoretical evidence base: 45 of 45 study "
                      "objectives invoke no named theory or framework.",
        known_summary="Trust and risk shape adoption intentions.",
        unknown_summary="No named theory explains why the effects occur.")


def _run_ns():
    return SimpleNamespace(analysis_type="full_suite",
                            results_dict=FULL_SUITE_RESULTS)


def _materials(with_results=True):
    return {"gap": _gap_ns(), "protocol": None,
            "analyses": [_run_ns()] if with_results else [],
            "evidence": [], "n_evidence_total": 44}


# ---------------------------------------------------------------------------
# 5. p-values never print as 'p = 0'
# ---------------------------------------------------------------------------

def test_fmt_p():
    assert agent6._fmt_p(0.0) == "p < 0.001"
    assert agent6._fmt_p(6.99e-72) == "p < 0.001"
    assert agent6._fmt_p(0.0009) == "p < 0.001"
    assert agent6._fmt_p(0.001) == "p = 0.001"
    assert agent6._fmt_p(0.8996) == "p = 0.9"
    assert agent6._fmt_p(None) == "p = n/a"


def test_regression_lines_never_print_p_equals_zero():
    import re as _re
    lines = agent6._regression_lines(FULL_SUITE_RESULTS["regression"])
    joined = "\n".join(lines)
    # 'p = 0' as a standalone value (the old 'p = 0' defect) — 'p = 0.9' /
    # 'p = 0.985' are fine, so match only a bare zero, not a decimal.
    assert _re.search(r"p = 0(?![\d.])", joined) is None
    assert "trust_av_1to7: b = 0.9496, SE = 0.0709, p < 0.001 *" in joined
    assert "R² = 0.7736." in joined


def test_correlation_lines_never_print_tiny_p_raw():
    lines = agent6._correlation_lines(
        FULL_SUITE_RESULTS["correlations"], limit=3)
    assert "6.99e-72" not in "\n".join(lines)
    assert "p < 0.001" in "\n".join(lines)


# ---------------------------------------------------------------------------
# 3. citation-only claims are not evidence
# ---------------------------------------------------------------------------

def test_looks_like_citation():
    assert agent6._looks_like_citation(
        "Chiu, Y.-C., & Tzeng, G.-H. (1999).") is True
    assert agent6._looks_like_citation(
        "Trust in autonomous vehicles depends on perceived risk and "
        "prior experience.") is False
    # A real claim that happens to cite a year is kept.
    assert agent6._looks_like_citation(
        "Perceived risk was higher in 2020 than in 2019 (Smith, 2021).") \
        is False
    assert agent6._looks_like_citation("") is False
    # 'Lee et al. (2024).' is also a bare reference, not a claim.
    assert agent6._looks_like_citation("Lee et al. (2024).") is True


def test_cite_uses_full_title_authors_and_no_placeholder():
    ev = {"title": LONG_TITLE, "authors": "Pervez et al.",
          "source_link": "source-unknown#page=16", "page_number": 16}
    out = agent6._cite(ev)
    assert LONG_TITLE in out
    assert "Pervez et al." in out
    assert "p. 16" in out
    assert "source-unknown" not in out
    assert "An extended go" not in out  # the old 70-char mid-word cut
    ev["source_link"] = "https://doi.org/10.1016/j.trf.2026.103785"
    out = agent6._cite(ev)
    assert "](https://doi.org/10.1016/j.trf.2026.103785)" in out


def test_resolve_source_link_prefers_real_links():
    from app.models.schemas import Paper
    paper = Paper(title=LONG_TITLE, authors=AUTHORS_JSON,
                  doi="10.1016/j.trf.2026.103785",
                  source_link="https://doi.org/10.1016/j.trf.2026.103785")
    ev = SimpleNamespace(source_url="source-unknown#page=16")
    assert agent6._resolve_source_link(ev, paper) == \
        "https://doi.org/10.1016/j.trf.2026.103785"
    ev2 = SimpleNamespace(
        source_url="https://example.org/paper#page=3")
    assert agent6._resolve_source_link(ev2, paper) == \
        "https://example.org/paper#page=3"
    paper2 = Paper(title="T", authors="[]", doi="10.1/xyz",
                   source_link=None)
    assert agent6._resolve_source_link(ev, paper2) == "https://doi.org/10.1/xyz"
    assert agent6._resolve_source_link(ev, None) == ""


def test_short_authors():
    assert agent6._short_authors(["Pervez", "Nguyen-Phuoc", "Lee"]) == \
        "Pervez et al."
    assert agent6._short_authors(["Pervez", "Lee"]) == "Pervez & Lee"
    assert agent6._short_authors(["Pervez"]) == "Pervez"
    assert agent6._short_authors([]) == ""


# ---------------------------------------------------------------------------
# 2. no section ends mid-sentence
# ---------------------------------------------------------------------------

def test_ensure_complete():
    good = "First sentence. Second sentence."
    assert agent6._ensure_complete(good) == good
    cut = ("Electric motorcycles occupy a growing share of personal "
           "mobility research. The analytic suite (n = 220) models "
           "acceptance intention as a function of")
    out = agent6._ensure_complete(cut)
    assert out is not None
    assert out.endswith("research.")
    assert "function of" not in out
    assert agent6._ensure_complete("No sentence boundary here at all") is None
    assert agent6._ensure_complete("   ") is None
    # One fragment with no complete sentence: nothing to keep.
    assert agent6._ensure_complete("Ends with a comma,") is None


def test_build_section_truncated_llm_is_cut_back_not_stored(monkeypatch):
    monkeypatch.setattr("app.core.llm.is_configured", lambda: True)
    truncated = ("Electric motorcycles occupy a growing share of personal "
                 "mobility research. The analytic suite (n = 220) models "
                 "acceptance intention as a function of")
    monkeypatch.setattr(agent6, "_llm_section",
                        lambda name, m, hint: truncated)
    text, prov = agent6._build_section(
        "introduction", _materials(), "")
    assert prov == "llm"
    assert text.endswith("research.")
    assert "function of" not in text


def test_build_section_unusable_llm_falls_back_to_template(monkeypatch):
    monkeypatch.setattr("app.core.llm.is_configured", lambda: True)
    monkeypatch.setattr(agent6, "_llm_section",
                        lambda name, m, hint: "models acceptance as a")
    text, prov = agent6._build_section(
        "discussion", _materials(), "")
    assert prov == "template"
    assert text.endswith(".")
    assert "models acceptance as a" not in text


def test_build_section_complete_llm_is_kept(monkeypatch):
    monkeypatch.setattr("app.core.llm.is_configured", lambda: True)
    monkeypatch.setattr(agent6, "_llm_section",
                        lambda name, m, hint: "A complete section. Done.")
    text, prov = agent6._build_section("conclusion", _materials(), "")
    assert (text, prov) == ("A complete section. Done.", "llm")


# ---------------------------------------------------------------------------
# 1. Discussion discusses the ACTUAL results
# ---------------------------------------------------------------------------

def test_discussion_with_results_names_real_numbers():
    text = agent6._sec_discussion(_materials(with_results=True), "")
    assert "trust_av_1to7" in text
    assert "0.9496" in text
    assert "0.7736" in text
    assert "p < 0.001" in text
    assert "perceived_risk_1to7" in text  # named as non-significant
    assert "unquantified" not in text
    assert "no coefficients" not in text.lower()


def test_discussion_without_results_says_unquantified():
    text = agent6._sec_discussion(_materials(with_results=False), "")
    assert "unquantified" in text


def test_results_summary_surfaces_regression_not_descriptives():
    summary = agent6._results_summary({"analyses": [_run_ns()]})
    assert "0.9496" in summary
    assert "R² = 0.7736" in summary
    assert "p < 0.001" in summary
    brief = agent6._materials_brief(_materials(with_results=True))
    assert "0.9496" in brief


# ---------------------------------------------------------------------------
# 4 + 3. end-to-end draft: total count, citation filter, readable appendix
# ---------------------------------------------------------------------------

def _seed_paper_evidence(db, n_evidence=25, with_citation_only=False):
    from app.models.schemas import Evidence, Paper
    db.add(Paper(id="p1", project_id="p1", title=LONG_TITLE,
                 authors=AUTHORS_JSON, journal="Transp. Res. Part F",
                 doi="10.1016/j.trf.2026.103785",
                 source_link="https://doi.org/10.1016/j.trf.2026.103785"))
    for i in range(n_evidence):
        db.add(Evidence(
            id=f"e{i}", paper_id="p1", project_id="p1",
            claim_text=("Trust in autonomous vehicles depends on perceived "
                        f"risk and prior experience (finding {i})."),
            page_number=5 + i % 10,
            source_url="source-unknown#page=5",  # as in the live DB
            verification_state="verified"))
    if with_citation_only:
        db.add(Evidence(
            id="e_cite", paper_id="p1", project_id="p1",
            claim_text="Chiu, Y.-C., & Tzeng, G.-H. (1999).",
            page_number=32, source_url="source-unknown#page=32",
            verification_state="verified"))
    db.commit()


def test_draft_abstract_counts_project_total_not_fetch_limit(monkeypatch):
    _no_llm(monkeypatch)
    db = _mem_db()
    _seed_paper_evidence(db, n_evidence=25)
    out = agent6.draft_manuscript(db, "p1", sections=["abstract"])
    assert "25 extracted evidence items" in out["sections"]["abstract"]
    assert "20 extracted evidence items" not in out["sections"]["abstract"]


def test_draft_drops_citation_only_evidence_and_labels_sources(monkeypatch):
    _no_llm(monkeypatch)
    db = _mem_db()
    _seed_paper_evidence(db, n_evidence=9, with_citation_only=True)
    out = agent6.draft_manuscript(db, "p1", sections=["results"])
    results = out["sections"]["results"]
    assert "Chiu" not in results
    assert "source-unknown" not in results
    assert LONG_TITLE in results
    assert "Pervez et al." in results
    labels = out["evidence_map"][0]["citation_labels"]
    assert labels and all("source-unknown" not in lbl for lbl in labels)
    assert any(LONG_TITLE in lbl and "Pervez et al." in lbl
               for lbl in labels)
    assert all("https://doi.org/10.1016/j.trf.2026.103785" in u
               for u in out["evidence_map"][0]["citations"])


def test_draft_results_and_discussion_with_real_run(monkeypatch):
    _no_llm(monkeypatch)
    import json as _json
    from app.models.schemas import AnalysisRun
    db = _mem_db()
    _seed_paper_evidence(db, n_evidence=5)
    db.add(AnalysisRun(
        id="r1", project_id="p1", analysis_type="full_suite",
        dataset_name="av_trust_vru_SYNTHETIC.csv",
        dataset_checksum="9e30c224d3743f9a",
        results=_json.dumps(FULL_SUITE_RESULTS),
        approval_status="approved"))
    db.commit()
    out = agent6.draft_manuscript(db, "p1",
                                  sections=["results", "discussion"])
    results = out["sections"]["results"]
    discussion = out["sections"]["discussion"]
    import re as _re
    assert _re.search(r"p = 0(?![\d.])", results) is None
    assert "p < 0.001" in results
    assert "trust_av_1to7: b = 0.9496" in results
    assert "trust_av_1to7" in discussion
    assert "0.7736" in discussion
    assert "unquantified" not in discussion
    for text in out["sections"].values():
        assert text.strip()[-1] in ".!?…\"'”’)]}"


def test_export_docx_appendix_uses_readable_labels(monkeypatch, tmp_path):
    """The .docx appendix must show title/authors, never 'source-unknown'."""
    _no_llm(monkeypatch)
    db = _mem_db()
    _seed_paper_evidence(db, n_evidence=3)
    out = agent6.draft_manuscript(db, "p1", sections=["results"])
    path = agent6.export_docx(out["id"], db)
    import docx as _docx
    text = "\n".join(p.text for p in _docx.Document(path).paragraphs)
    assert "source-unknown" not in text
    assert LONG_TITLE in text
    assert "Pervez et al." in text


# ---------------------------------------------------------------------------
# Agent 2 root fix: no new 'source-unknown' pointers when the paper is known
# ---------------------------------------------------------------------------

def test_extract_resolves_source_from_paper_row(monkeypatch):
    from app.models.schemas import Paper

    def fake_query(paper_id, query_text, n_results):
        return [{"passage_text": "Trust predicts acceptance of autonomous "
                                 "vehicles among vulnerable road users.",
                 "metadata": {"page_number": 6}}]

    monkeypatch.setattr(agent2, "_query_passages", fake_query)
    db = _mem_db()
    db.add(Paper(id="p1", project_id="p1", title=LONG_TITLE,
                 authors=AUTHORS_JSON,
                 source_link="https://doi.org/10.1016/j.trf.2026.103785",
                 status="full_text_parsed"))
    db.commit()
    ext = agent2.extract_structured_evidence(
        "p1", "trust AV", source_doi_or_url=None, db=db, project_id="p1")
    pointers = [f["source_pointer"] for f in ext["key_findings"]]
    assert pointers
    assert all(p.startswith("https://doi.org/10.1016/j.trf.2026.103785")
               for p in pointers)
    assert all("source-unknown" not in p for p in pointers)


# ---------------------------------------------------------------------------
# 6. advance_to_design re-attempt dedupes protocols
# ---------------------------------------------------------------------------

def _seed_design_task(db, status, protocol_status=None, link=True):
    from app.models.schemas import GapBrief, Project, ResearchProtocol, Task
    # The Project row must exist: _ensure_project would otherwise create a
    # 'Default workspace' project and reassign the task, so gap lookup by
    # project would find nothing.
    db.add(Project(id="p1", name="Client Mobility Research"))
    db.add(Task(task_id="t1", query="Trust and acceptance of AVs",
                project_id="p1", status=status, agent_name="supervisor"))
    db.add(GapBrief(id="g1", project_id="p1", task_id="t1",
                    gap_statement="Atheoretical evidence base.",
                    gap_type="theoretical",
                    researcher_decision="approved"))
    if protocol_status is not None:
        db.add(ResearchProtocol(
            id="pr1", project_id="p1", task_id="t1" if link else None,
            gap_id="g1", design_type="mixed_methods", title="t",
            approval_status=protocol_status))
    db.commit()


def _protocols_for_gap(db, gap_id="g1"):
    from app.agents import agent4_design as agent4
    return [p for p in agent4.list_protocols(db, project_id="p1")
            if p.gap_id == gap_id]


def test_advance_to_design_from_failed_reuses_protocol(monkeypatch):
    _no_llm(monkeypatch)
    db = _mem_db()
    _seed_design_task(db, "failed", protocol_status="pending")
    out = Supervisor(db).advance_to_design("t1")
    assert out.status == "needs_protocol_approval"
    rows = _protocols_for_gap(db)
    assert len(rows) == 1
    assert rows[0].id == "pr1"


def test_advance_to_design_claims_standalone_protocol(monkeypatch):
    _no_llm(monkeypatch)
    db = _mem_db()
    _seed_design_task(db, "failed", protocol_status="pending", link=False)
    out = Supervisor(db).advance_to_design("t1")
    assert out.status == "needs_protocol_approval"
    rows = _protocols_for_gap(db)
    assert len(rows) == 1
    assert rows[0].task_id == "t1"


def test_advance_to_design_rejected_protocol_gets_fresh_draft(monkeypatch):
    _no_llm(monkeypatch)
    db = _mem_db()
    _seed_design_task(db, "failed", protocol_status="rejected")
    out = Supervisor(db).advance_to_design("t1")
    assert out.status == "needs_protocol_approval"
    rows = _protocols_for_gap(db)
    assert len(rows) == 2
    assert {r.approval_status for r in rows} == {"rejected", "pending"}


def test_advance_to_design_creates_when_none_exist(monkeypatch):
    _no_llm(monkeypatch)
    db = _mem_db()
    _seed_design_task(db, "needs_gap_approval")
    out = Supervisor(db).advance_to_design("t1")
    assert out.status == "needs_protocol_approval"
    assert len(_protocols_for_gap(db)) == 1


def test_advance_to_design_still_rejects_queued(monkeypatch):
    _no_llm(monkeypatch)
    db = _mem_db()
    _seed_design_task(db, "queued")
    with pytest.raises(ValueError, match="not awaiting gap decisions"):
        Supervisor(db).advance_to_design("t1")


# ---------------------------------------------------------------------------
# UI reachability: failed tasks in the Gaps dropdown; readable evidence map
# ---------------------------------------------------------------------------

def test_ui_gaps_dropdown_includes_failed_tasks():
    import re as _re
    src = (ROOT / "ui" / "app.py").read_text(encoding="utf-8")
    # The filter spans two lines (list comprehension + status check).
    assert _re.search(
        r'tasks_g = \[t for t in \(api_get\("/supervisor/tasks"\) or \[\]\)\s+'
        r'if t\["status"\] in \("needs_gap_approval", "failed"\)\]',
        src) is not None


def test_ui_evidence_map_renders_labels():
    src = (ROOT / "ui" / "app.py").read_text(encoding="utf-8")
    assert "citation_labels" in src
