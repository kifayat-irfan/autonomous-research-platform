"""Tests for the 2026-12-06 advance-button failure (Round 5h).

Live incident: the user clicked "Advance to analysis (Agent 5)" with the
synthetic CSV (full_suite, outcome acceptance_intention_1to7). The app spun
and stopped, no run appeared in "Analysis runs", and the task phase stayed
`needs_protocol_approval` — with NO error visible anywhere.

Root cause (two parts):
  1. BY DESIGN, a passing Agent 7 audit leaves the task in
     `needs_protocol_approval` (Supervisor._phase_audit: the approved +
     audited protocol is now ready for Phase 3, and advance_to_analysis
     accepts exactly that status). The "stuck" phase after the audit was
     not a bug.
  2. REAL BUG (UI): every pipeline-advance button did
     `api_post(...); st.rerun()` unconditionally. api_post() shows a backend
     failure via st.error — but the immediate st.rerun() wiped the message
     before the user could read it. Any backend failure on an advance click
     therefore looked like a silent no-op. Fix: rerun only on success
     (api_post_rerun helper, or an `if res is not None` guard).

Tests:
  1. AST guard: no "Advance"-labelled button handler in ui/app.py may
     contain an unguarded st.rerun() (a rerun nested inside an `if` is a
     guard and is allowed; api_post_rerun contains no literal st.rerun
     at the call site).
  2. Backend regression: advance_to_analysis with the live demo inputs
     (synthetic CSV, full_suite, outcome acceptance_intention_1to7) moves
     the task to needs_analysis_approval and persists exactly one run.
"""
import ast
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from app.agents import agent5_analysis as agent5

UI_PATH = ROOT / "ui" / "app.py"

_ADVANCE_WORDS = ("Advance", "Final audit", "Gap discovery")


def _is_st_button_call(node):
    return (isinstance(node, ast.Call)
            and isinstance(node.func, ast.Attribute)
            and node.func.attr == "button"
            and isinstance(node.func.value, ast.Name)
            and node.func.value.id == "st")


def _button_labels(node):
    labels = []
    for child in ast.walk(node):
        if _is_st_button_call(child) and child.args \
                and isinstance(child.args[0], ast.Constant):
            labels.append(str(child.args[0].value))
    return labels


def _has_unguarded_rerun(stmts):
    """True if stmts contain a st.rerun() NOT nested inside an If.

    A rerun inside an `if` (e.g. `if res is not None: st.rerun()`) is a
    success guard and is allowed; only bare, unconditional reruns are
    flagged. Descending into `with` blocks is required (the old analysis
    handler reran right after a `with st.spinner(...)` block).
    """
    for stmt in stmts:
        if isinstance(stmt, ast.If):
            continue  # guarded branch — do not descend
        for child in ast.walk(stmt):
            if (isinstance(child, ast.Call)
                    and isinstance(child.func, ast.Attribute)
                    and child.func.attr == "rerun"
                    and isinstance(child.func.value, ast.Name)
                    and child.func.value.id == "st"):
                return True
    return False


def test_advance_buttons_never_rerun_unconditionally():
    tree = ast.parse(UI_PATH.read_text(encoding="utf-8"))
    offenders = []
    for node in ast.walk(tree):
        if not isinstance(node, ast.If):
            continue
        labels = _button_labels(node.test)
        if not any(w in label for label in labels for w in _ADVANCE_WORDS):
            continue
        if _has_unguarded_rerun(node.body):
            offenders.append(labels)
    assert not offenders, (
        "Advance-button handler(s) rerun unconditionally after api_post — "
        "a failed POST would wipe the backend error before the user sees "
        f"it: {offenders}")


def _mem_db():
    from sqlalchemy import create_engine
    from sqlalchemy.orm import sessionmaker
    from app.models.schemas import Base
    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(engine)
    return sessionmaker(bind=engine)()


def test_advance_to_analysis_full_suite_synthetic_csv(tmp_path):
    """Backend path with the live demo inputs works end to end."""
    from app.agents.supervisor import Supervisor
    from app.models.schemas import ResearchProtocol, Task

    db = _mem_db()
    db.add(Task(task_id="t1", query="Trust and acceptance of AVs",
                project_id="p1", status="needs_protocol_approval",
                agent_name="supervisor"))
    db.add(ResearchProtocol(id="pr1", project_id="p1", task_id="t1",
                            gap_id="g1", design_type="mixed_methods",
                            title="t", approval_status="approved"))
    db.commit()

    csv = tmp_path / "synthetic.csv"
    header = ("respondent_id,road_user_type,age,av_familiarity_1to5,"
              "trust_av_1to7,perceived_risk_1to7,acceptance_intention_1to7\n")
    # Independent (seeded) values per column: deterministic patterns would
    # make X'X singular (constant / perfectly collinear columns).
    import random as _random
    rng = _random.Random(42)
    rows = "\n".join(
        f"{i},motorcyclist,{rng.randint(19, 65)},{rng.randint(1, 5)},"
        f"{rng.randint(1, 7)},{rng.randint(1, 7)},{rng.randint(1, 7)}"
        for i in range(1, 31))
    csv.write_text(header + rows + "\n")

    out = Supervisor(db).advance_to_analysis(
        "t1", str(csv), "synthetic.csv", "full_suite",
        {"outcome": "acceptance_intention_1to7"})
    assert out.status == "needs_analysis_approval"
    assert out.error is None
    runs = agent5.list_runs(db, task_id="t1")
    assert len(runs) == 1
    assert runs[0].results_dict["outcome"] == "acceptance_intention_1to7"
    assert "regression" in runs[0].results_dict
