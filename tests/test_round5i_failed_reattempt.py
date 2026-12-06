"""Tests for the 2026-12-06 failed-step recovery trap (Round 5i).

Live incident: the task-linked analysis advance failed with
"Analysis failed: Outcome column 'respondent_id' not numeric/present."
Cause: after git pull + F5 + CSV re-upload, the outcome dropdown reset to
its default (first column, respondent_id) — the user had set
acceptance_intention_1to7 before the refresh but missed it on re-upload.
The task landed in status "failed", and the ONLY reset path (retry_task)
re-runs the FULL pipeline from discovery — a huge redo for a one-field
input mistake.

Fixes:
  1. Gated advances accept status "failed" again (audit, analysis,
     writing, final audit): the step's own inputs/artifacts still exist
     and are re-validated inside each method, so a re-attempt creates a
     fresh artifact instead of forcing a full restart. A genuinely wrong
     status (e.g. "queued") is still rejected.
  2. The full_suite outcome dropdown now defaults to an explicit
     "(auto-detect)" option that sends no outcome, so a fresh upload
     never silently submits an ID column. Backend auto-detect picks
     acceptance_intention_1to7 for the synthetic CSV.
  3. UI: the failed task now appears in the task-linked Analysis /
     Protocols / Writing dropdowns, and the failed task card warns
     against Retry (full restart) in favour of re-attempting the step.
"""
import ast
import random as _random
import re
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from app.agents import agent5_analysis as agent5  # noqa: E402
from app.agents.supervisor import Supervisor  # noqa: E402
from app.models.schemas import ResearchProtocol, Task  # noqa: E402

UI_PATH = ROOT / "ui" / "app.py"
REAL_CSV = ROOT.parent / "av_trust_vru_SYNTHETIC.csv"

HEADER = ("respondent_id,road_user_type,age,gender,av_familiarity_1to5,"
          "prior_av_experience,trust_av_1to7,perceived_risk_1to7,"
          "acceptance_intention_1to7\n")


def _mem_db():
    from sqlalchemy import create_engine
    from sqlalchemy.orm import sessionmaker
    from app.models.schemas import Base
    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(engine)
    return sessionmaker(bind=engine)()


def _synthetic_csv(path):
    """Same columns as the live demo CSV, independent random values."""
    rng = _random.Random(42)
    rows = "\n".join(
        f"{i},motorcyclist,{rng.randint(19, 65)},"
        f"{rng.choice(['male', 'female'])},{rng.randint(1, 5)},"
        f"{rng.choice(['yes', 'no'])},{rng.randint(1, 7)},"
        f"{rng.randint(1, 7)},{rng.randint(1, 7)}"
        for i in range(1, 31))
    path.write_text(HEADER + rows + "\n")
    return path


def _task_with_protocol(db, status):
    db.add(Task(task_id="t1", query="Trust and acceptance of AVs",
                project_id="p1", status=status, agent_name="supervisor"))
    db.add(ResearchProtocol(id="pr1", project_id="p1", task_id="t1",
                            gap_id="g1", design_type="mixed_methods",
                            title="t", approval_status="approved"))
    db.commit()


def test_detect_outcome_picks_acceptance_for_synthetic_columns():
    cols = ["age", "av_familiarity_1to5", "trust_av_1to7",
            "perceived_risk_1to7", "acceptance_intention_1to7"]
    assert agent5._detect_outcome(cols) == "acceptance_intention_1to7"


def test_advance_to_analysis_from_failed_auto_detects_outcome(tmp_path):
    """The live incident replayed: failed task + config without outcome."""
    db = _mem_db()
    _task_with_protocol(db, "failed")
    csv = _synthetic_csv(tmp_path / "synthetic.csv")

    out = Supervisor(db).advance_to_analysis(
        "t1", str(csv), "synthetic.csv", "full_suite", {})
    assert out.status == "needs_analysis_approval"
    assert out.error is None
    runs = agent5.list_runs(db, task_id="t1")
    assert len(runs) == 1
    assert runs[0].results_dict["outcome"] == "acceptance_intention_1to7"
    assert "regression" in runs[0].results_dict


@pytest.mark.skipif(not REAL_CSV.exists(), reason="real demo CSV not present")
def test_advance_to_analysis_from_failed_real_demo_csv():
    """Same replay against the actual file the user uploads."""
    db = _mem_db()
    _task_with_protocol(db, "failed")
    out = Supervisor(db).advance_to_analysis(
        "t1", str(REAL_CSV), "av_trust_vru_SYNTHETIC.csv", "full_suite", {})
    assert out.status == "needs_analysis_approval"
    runs = agent5.list_runs(db, task_id="t1")
    assert len(runs) == 1
    assert runs[0].results_dict["outcome"] == "acceptance_intention_1to7"


def test_advance_to_analysis_still_rejects_queued(tmp_path):
    db = _mem_db()
    _task_with_protocol(db, "queued")
    csv = _synthetic_csv(tmp_path / "synthetic.csv")
    with pytest.raises(ValueError, match="not ready for analysis"):
        Supervisor(db).advance_to_analysis(
            "t1", str(csv), "synthetic.csv", "full_suite", {})


def _failed_task_no_artifacts(db, status):
    db.add(Task(task_id="t1", query="Trust and acceptance of AVs",
                project_id="p1", status=status, agent_name="supervisor"))
    db.commit()


def test_advance_to_audit_from_failed_passes_status_gate():
    """Failed + no approved protocols -> prerequisite error, NOT status error."""
    db = _mem_db()
    _failed_task_no_artifacts(db, "failed")
    with pytest.raises(ValueError, match="No protocols approved yet"):
        Supervisor(db).advance_to_audit("t1")


def test_advance_to_audit_still_rejects_queued():
    db = _mem_db()
    _failed_task_no_artifacts(db, "queued")
    with pytest.raises(ValueError, match="not awaiting protocol decisions"):
        Supervisor(db).advance_to_audit("t1")


def test_advance_to_writing_from_failed_passes_status_gate():
    db = _mem_db()
    _failed_task_no_artifacts(db, "failed")
    with pytest.raises(ValueError, match="No analysis runs approved yet"):
        Supervisor(db).advance_to_writing("t1")


def test_advance_to_writing_still_rejects_queued():
    db = _mem_db()
    _failed_task_no_artifacts(db, "queued")
    with pytest.raises(ValueError, match="not awaiting analysis decisions"):
        Supervisor(db).advance_to_writing("t1")


def test_advance_to_final_audit_from_failed_passes_status_gate():
    db = _mem_db()
    _failed_task_no_artifacts(db, "failed")
    with pytest.raises(ValueError, match="No manuscripts approved yet"):
        Supervisor(db).advance_to_final_audit("t1")


def test_advance_to_final_audit_still_rejects_queued():
    db = _mem_db()
    _failed_task_no_artifacts(db, "queued")
    with pytest.raises(ValueError, match="not awaiting manuscript decisions"):
        Supervisor(db).advance_to_final_audit("t1")


def test_outcome_dropdown_defaults_to_true_auto_detect():
    """The full_suite outcome widget must offer "(auto-detect)" and only
    submit cfg['outcome'] when a real column is chosen."""
    src = UI_PATH.read_text(encoding="utf-8")
    assert '"(auto-detect)"' in src
    assert 'if oc != "(auto-detect)":' in src
    # The old trap: a bare _col_input() call for the full_suite outcome
    # (selectbox defaulting to the first column) must be gone.
    assert '_col_input("Outcome column (optional — auto-detect)"' not in src


def test_failed_tasks_listed_in_task_linked_forms():
    """A failed task must be selectable in the re-attempt dropdowns."""
    src = re.sub(r"\s+", " ", UI_PATH.read_text(encoding="utf-8"))
    assert 'if t["status"] in ("needs_protocol_approval", "verified", "failed")' in src
    assert 'if t["status"] in ("needs_protocol_approval", "failed")' in src
    assert ('if t["status"] in ("needs_analysis_approval", '
            '"needs_manuscript_approval", "failed")' in src)
    # The failed task card must warn against full-pipeline Retry.
    assert "Retry restarts the whole pipeline" in src
