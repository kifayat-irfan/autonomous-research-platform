"""Agent 6 — Personalized Scientific Writing.

Builds a private style profile from the researcher's own approved texts
(retrieval + explicit feedback first, per spec 4.4 — never presented as
automatic fine-tuning), then drafts manuscript sections strictly from
verified project materials: approved gaps, protocols, approved analyses,
and source-anchored evidence.

COMPULSORY RULES (spec 2 / Agent 6):
  - Do NOT invent citations, numbers, or interpretations. Every cited
    claim comes from the project's evidence bank with its source link.
  - Keep cited claims tied to sources via an explicit evidence map.
  - Drafts are drafts: researcher approval gates any release.
"""
import json
import logging
import os
import re
import time
from collections import Counter
from typing import Dict, List

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.config import DATA_DIR
from app.models.schemas import (
    AnalysisRun,
    Evidence,
    GapBrief,
    Manuscript,
    ResearchProtocol,
)

log = logging.getLogger(__name__)

METHOD = "template_drafting_v1"
MANUSCRIPT_DIR = DATA_DIR / "manuscripts"

WRITABLE_SECTIONS = ["abstract", "introduction", "methods", "results",
                     "discussion", "conclusion"]


# ---------------------------------------------------------------------------
# 1. Style profile (from the researcher's own texts)
# ---------------------------------------------------------------------------

def build_style_profile(corpus_texts: List[str]) -> Dict:
    """Quantify writing style from researcher-supplied texts."""
    texts = [t for t in corpus_texts if t and t.strip()]
    if not texts:
        raise ValueError("At least one non-empty text is required.")
    full = "\n\n".join(texts)
    sentences = [s for s in re.split(r"(?<=[.!?])\s+", full) if s.strip()]
    words = re.findall(r"[A-Za-z']+", full)
    paras = [p for p in full.split("\n\n") if p.strip()]
    n_w = max(len(words), 1)

    passive = len(re.findall(
        r"\b(was|were|been|is|are|be|being)\s+[a-z]+ed\b", full, re.IGNORECASE))
    hedges = len(re.findall(
        r"\b(may|might|suggests?|indicates?|potentially|likely|tends? to|"
        r"appears? to)\b", full, re.IGNORECASE))
    connectors = Counter(re.findall(
        r"\b(however|moreover|furthermore|therefore|thus|in contrast|"
        r"consequently|notably|specifically)\b", full, re.IGNORECASE))
    first_person = len(re.findall(r"\b(we|our|I|my)\b", full, re.IGNORECASE))

    profile = {
        "n_texts": len(texts),
        "avg_sentence_length_words": round(
            sum(len(re.findall(r"[A-Za-z']+", s)) for s in sentences)
            / max(len(sentences), 1), 1),
        "avg_paragraph_length_sentences": round(len(sentences) / max(len(paras), 1), 1),
        "avg_word_length_chars": round(
            sum(len(w) for w in words) / n_w, 2),
        "passive_constructions_per_1000w": round(passive / n_w * 1000, 1),
        "hedging_per_1000w": round(hedges / n_w * 1000, 1),
        "first_person_per_1000w": round(first_person / n_w * 1000, 1),
        "favored_connectors": dict(connectors.most_common(8)),
        "method": ("Style profile derived from the researcher's own texts via "
                   "retrieval + explicit feedback (spec 4.4). This is not "
                   "automatic fine-tuning."),
    }
    return profile


def _style_hint(profile: Dict | None) -> str:
    if not profile:
        return ""
    s = profile
    bits = []
    if s.get("avg_sentence_length_words"):
        bits.append(f"aim for ~{s['avg_sentence_length_words']:.0f} words per sentence")
    if s.get("favored_connectors"):
        fav = ", ".join(list(s["favored_connectors"])[:3])
        bits.append(f"favor connectors like: {fav}")
    if s.get("first_person_per_1000w", 0) < 5:
        bits.append("avoid first person; prefer impersonal constructions")
    else:
        bits.append("first person ('we') is acceptable")
    return "Style guidance: " + "; ".join(bits) + "." if bits else ""


# ---------------------------------------------------------------------------
# 1b. Automatic tone learning (Round 5k)
#
# The profile used to be static: it was written only through the explicit
# POST /writing/style-profile endpoint. Now the agent LEARNS the client's
# tone over time — every paper added to the bank and every approved
# manuscript folds into the corpus and a new profile version is saved.
# Each version is a ProjectDecision of type "style_profile" (Agent 8);
# get_latest_decision() returns the newest, so drafting always uses the
# latest profile. A bad/empty recompute never wipes a good profile.
# ---------------------------------------------------------------------------

# Corpus bounds: keep every recompute fast (pure regex over bounded text).
MAX_PAPERS_PER_REFRESH = 20
CHARS_PER_PAPER = 6000
MAX_CORPUS_CHARS = 120_000
MIN_CORPUS_WORDS = 200
MIN_TEXT_WORDS = 50
# "papers_added" fires once per paper in a bulk upload — a short cooldown
# keeps a 9-paper batch from paying for 9 full recomputes. The UI's
# trailing rebuild (or the next trigger) always lands the final state.
_PAPER_REFRESH_COOLDOWN_S = 120
_last_paper_refresh: Dict[str, float] = {}


def _profile_is_sane(profile: Dict) -> bool:
    """Sanity-gate a recomputed profile before it may replace the old one."""
    try:
        avg = float(profile["avg_sentence_length_words"])
        if not (3 <= avg <= 80):
            return False
        for key in ("passive_constructions_per_1000w",
                    "hedging_per_1000w", "first_person_per_1000w"):
            val = float(profile.get(key, -1))
            if val < 0 or val > 1000:
                return False
        if int(profile.get("n_texts", 0)) < 1:
            return False
        return True
    except (KeyError, TypeError, ValueError):
        return False


def _paper_text(paper, has_fitz: bool) -> str:
    """Bounded style text for one paper: abstract + first pages of the PDF."""
    parts = []
    if paper.abstract and paper.abstract.strip():
        parts.append(paper.abstract.strip())
    if has_fitz and paper.pdf_path and os.path.exists(paper.pdf_path):
        try:
            import fitz
            doc = fitz.open(paper.pdf_path)
            try:
                for page in list(doc)[:3]:
                    text = (page.get_text() or "").strip()
                    if text:
                        parts.append(text)
                    if sum(len(x) for x in parts) >= CHARS_PER_PAPER:
                        break
            finally:
                doc.close()
        except Exception:
            log.warning("Could not read PDF %s for style corpus",
                        paper.pdf_path, exc_info=True)
    return "\n\n".join(parts)[:CHARS_PER_PAPER]


def _project_corpus_texts(db: Session, project_id: str):
    """Gather the tone-learning corpus: project papers + approved manuscripts.

    Returns (texts, n_papers_with_text, n_approved_manuscripts).
    """
    from app.models.schemas import Manuscript, Paper
    try:
        import fitz  # noqa: F401
        has_fitz = True
    except ImportError:
        has_fitz = False
        log.info("PyMuPDF not installed; style corpus uses abstracts only.")
    papers = list(db.scalars(
        select(Paper).where(Paper.project_id == project_id)
        .order_by(Paper.created_at.desc())
        .limit(MAX_PAPERS_PER_REFRESH)).all())
    texts, n_papers, total = [], 0, 0
    for paper in papers:
        text = _paper_text(paper, has_fitz)
        if len(text.split()) >= MIN_TEXT_WORDS:
            texts.append(text)
            n_papers += 1
            total += len(text)
        if total >= MAX_CORPUS_CHARS:
            break
    manuscripts = list(db.scalars(
        select(Manuscript).where(
            Manuscript.project_id == project_id,
            Manuscript.approval_status == "approved")).all())
    n_ms = 0
    for ms in manuscripts:
        try:
            mtext = "\n\n".join(str(v) for v in ms.sections_dict.values())
        except Exception:
            continue
        if len(mtext.split()) >= MIN_TEXT_WORDS:
            texts.append(mtext[:20000])
            n_ms += 1
    return texts, n_papers, n_ms


def refresh_style_profile(db: Session, project_id: str, trigger: str,
                          task_id: str | None = None) -> Dict | None:
    """Recompute the stored style profile from the project's current corpus.

    Triggers: "papers_added" | "manuscript_approved" | "manual".
    Never raises and never wipes a good profile: a too-small corpus, an
    insane recompute, or any internal error keeps the previous version
    untouched (returns None). Returns the saved details dict on success.
    """
    if trigger == "papers_added":
        last = _last_paper_refresh.get(project_id, 0.0)
        if time.monotonic() - last < _PAPER_REFRESH_COOLDOWN_S:
            log.info("Style refresh skipped (cooldown) project=%s",
                     project_id[:8])
            return None
    try:
        texts, n_papers, n_ms = _project_corpus_texts(db, project_id)
        total_words = sum(len(t.split()) for t in texts)
        if not texts or total_words < MIN_CORPUS_WORDS:
            log.warning("Style refresh skipped: corpus too small "
                        "project=%s words=%d", project_id[:8], total_words)
            return None
        profile = build_style_profile(texts)
        if not _profile_is_sane(profile):
            log.warning("Style refresh skipped: insane profile project=%s",
                        project_id[:8])
            return None
        from app.agents import agent8_memory as agent8
        details = {**profile,
                   "trigger": trigger,
                   "n_papers": n_papers,
                   "n_approved_manuscripts": n_ms,
                   "n_texts": len(texts)}
        agent8.save_project_decision(db, project_id, "style_profile",
                                     details, user_approved=True,
                                     task_id=task_id)
        try:
            agent8.log_activity_feed(
                db, project_id, "agent6",
                f"Style profile updated ({trigger}): {n_papers} paper(s), "
                f"{n_ms} approved manuscript(s), "
                f"~{profile['avg_sentence_length_words']:.0f} words/sentence.",
                task_id=task_id)
        except Exception:
            log.warning("Style activity-feed entry failed", exc_info=True)
        if trigger == "papers_added":
            _last_paper_refresh[project_id] = time.monotonic()
        log.info("Style profile refreshed project=%s trigger=%s",
                 project_id[:8], trigger)
        return details
    except Exception:
        log.exception("Style refresh failed project=%s trigger=%s",
                      project_id[:8], trigger)
        return None


def get_style_profile_with_history(db: Session, project_id: str) -> Dict:
    """Current style profile + version history for a project.

    Stable API shape for the Streamlit UI and the React frontend:
    {project_id, profile, version, trigger, updated_at, n_papers,
     n_approved_manuscripts, n_texts, history: [{version, trigger,
     created_at, avg_sentence_length_words, passive/hedging/first-person
     per 1000w, favored_connectors, n_papers, n_approved_manuscripts,
     n_texts}]}. History is newest-first; version numbers count from the
    oldest version (=1). Decisions saved before Round 5k carry no trigger
    metadata and are reported as "manual".
    """
    from app.agents import agent8_memory as agent8
    rows = agent8.list_decisions(db, project_id, "style_profile", limit=50)
    total = len(rows)
    history = []
    for idx, row in enumerate(rows):
        try:
            details = row.details_dict
        except Exception:
            details = {}
        history.append({
            "version": total - idx,
            "trigger": details.get("trigger", "manual"),
            "created_at": (row.created_at.isoformat()
                           if row.created_at else None),
            "avg_sentence_length_words": details.get(
                "avg_sentence_length_words"),
            "passive_constructions_per_1000w": details.get(
                "passive_constructions_per_1000w"),
            "hedging_per_1000w": details.get("hedging_per_1000w"),
            "first_person_per_1000w": details.get("first_person_per_1000w"),
            "favored_connectors": details.get("favored_connectors") or {},
            "n_papers": details.get("n_papers"),
            "n_approved_manuscripts": details.get("n_approved_manuscripts"),
            "n_texts": details.get("n_texts"),
        })
    latest = history[0] if history else None
    profile = None
    if rows:
        try:
            profile = dict(rows[0].details_dict)
        except Exception:
            profile = None
    return {
        "project_id": project_id,
        "profile": profile,
        "version": total,
        "trigger": latest["trigger"] if latest else None,
        "updated_at": latest["created_at"] if latest else None,
        "n_papers": latest["n_papers"] if latest else None,
        "n_approved_manuscripts": (latest["n_approved_manuscripts"]
                                   if latest else None),
        "n_texts": latest["n_texts"] if latest else None,
        "history": history,
    }


# ---------------------------------------------------------------------------
# 2. Manuscript drafting (evidence-grounded only)
# ---------------------------------------------------------------------------

def _fmt_p(p) -> str:
    """Render a p-value honestly: never the literal 'p = 0'.

    A p-value is never exactly zero — it is just smaller than the reported
    precision. Values below 0.001 render as 'p < 0.001' (live defect
    2026-12-06: the manuscript printed 'p = 0' for trust).
    """
    if p is None:
        return "p = n/a"
    try:
        p = float(p)
    except (TypeError, ValueError):
        return "p = n/a"
    if p < 0.001:
        return "p < 0.001"
    return f"p = {p:.3g}"


def _short_authors(author_list: List[str]) -> str:
    """'Pervez et al.' / 'Pervez & Lee' / 'Pervez' from a full author list."""
    names = [a for a in (author_list or []) if a and str(a).strip()]
    if not names:
        return ""
    surnames = [str(n).split(",")[0].strip().split()[-1] for n in names]
    if len(surnames) == 1:
        return surnames[0]
    if len(surnames) == 2:
        return f"{surnames[0]} & {surnames[1]}"
    return f"{surnames[0]} et al."


def _is_placeholder_link(link: str | None) -> bool:
    """True for Agent 2's honest-but-unrenderable 'source-unknown' pointer."""
    return not link or str(link).startswith("source-unknown")


def _resolve_source_link(evidence_row, paper) -> str:
    """The link to render for one evidence item.

    Never returns the 'source-unknown#page=N' placeholder (live defect
    2026-12-06: the evidence appendix listed it for every section).
    Resolution order: the evidence row's own real URL, the paper's
    source_link, a DOI URL derived from the paper's DOI, else "" (no link
    — the citation still renders with title + authors + page).
    """
    own = getattr(evidence_row, "source_url", None)
    if own and not _is_placeholder_link(own):
        return own
    if paper is not None:
        if paper.source_link and not _is_placeholder_link(paper.source_link):
            return paper.source_link
        if paper.doi:
            doi = str(paper.doi).strip()
            if doi:
                return (doi if doi.startswith("http")
                        else f"https://doi.org/{doi}")
    return ""


_CITATION_ONLY_RE = re.compile(
    r"^(?P<names>[^()]{1,120}?)\((?P<year>19\d{2}|20\d{2})\)\s*\.?\s*$")

_SURNAME_RE = re.compile(r"[A-Z][a-z'’\-]*\.?")
_INITIALS_RE = re.compile(r"(?:[A-Z]\.)+(?:-[A-Z]\.)?")


def _looks_like_citation(text: str) -> bool:
    """True when a claim is only a bare author-year citation, no finding.

    Live defect 2026-12-06: a Results evidence bullet was exactly
    'Chiu, Y.-C., & Tzeng, G.-H. (1999).' — a reference, not a claim.
    Such rows must never render as evidence. The check is structural:
    the text must end with a bare (year) and everything before it must
    be surnames, initials, 'et al.' or '&' — a real claim ('Perceived
    risk was higher in 2020 than in 2019 (Smith, 2021).') has lowercase
    sentence words before the year and is kept.
    """
    t = (text or "").strip()
    if not t:
        return False
    m = _CITATION_ONLY_RE.match(t)
    if not m:
        return False
    names = m.group("names").strip()
    if "," not in names and "et al" not in names.lower():
        return False
    words = [w.strip(",").strip() for w in names.replace("&", " ").split()]
    words = [w for w in words if w]
    if not words or len(words) > 12:
        return False
    for w in words:
        if w.lower() in ("et", "al", "al."):
            continue
        if _SURNAME_RE.fullmatch(w) or _INITIALS_RE.fullmatch(w):
            continue
        return False
    return True


def _ensure_complete(text: str) -> str | None:
    """Guard: a generated section must end with a complete sentence.

    Live defect 2026-12-06: Introduction/Methods/Discussion all ended
    mid-sentence ('...as a function of', '...where', '...to explain the')
    because the LLM output was cut (provider-side) and stored verbatim.
    Returns the text unchanged when it ends with terminal punctuation;
    otherwise cuts back to the last complete sentence; returns None when
    too little complete text survives (caller falls back to the template).
    """
    t = (text or "").strip()
    if not t:
        return None
    if t[-1] in ".!?…\"'”’)]}":
        return t
    parts = re.split(r"(?<=[.!?…])\s+", t)
    if len(parts) > 1:
        kept = " ".join(parts[:-1]).strip()
        if len(kept) >= 60:
            return kept
    return None


def _cite(ev: Dict) -> str:
    """Full paper title + short authors + page — never truncated mid-word.

    Live defect 2026-12-06: titles were cut at 70 chars ('An extended
    go…') and the link was the 'source-unknown' placeholder. The link is
    rendered only when it is a real URL.
    """
    title = (ev.get("title") or "Untitled source").strip()
    authors = (ev.get("authors") or "").strip()
    label = f"{title} — {authors}" if authors else title
    page = ev.get("page_number")
    if page:
        label = f"{label}, p. {page}"
    link = ev.get("source_link") or ""
    if link and not _is_placeholder_link(link):
        return f"[{label}]({link})"
    return f"[{label}]"


def _citation_label(ev: Dict) -> str:
    """Human-readable citation for the appendix (no raw URLs)."""
    title = (ev.get("title") or "Untitled source").strip()
    authors = (ev.get("authors") or "").strip()
    label = f"{title} — {authors}" if authors else title
    page = ev.get("page_number")
    if page:
        label = f"{label}, p. {page}"
    return label


def _gather_materials(db: Session, project_id: str,
                      protocol_id: str | None) -> Dict:
    protocol = db.get(ResearchProtocol, protocol_id) if protocol_id else None
    gap = db.get(GapBrief, protocol.gap_id) if protocol else None
    analyses = db.scalars(
        select(AnalysisRun)
        .where(AnalysisRun.project_id == project_id,
               AnalysisRun.approval_status == "approved")
        .order_by(AnalysisRun.created_at.desc()).limit(5)).all()
    evidence = db.scalars(
        select(Evidence).where(Evidence.project_id == project_id)
        .order_by(Evidence.created_at.desc()).limit(20)).all()
    # The abstract reports the PROJECT total, not the 20-row render fetch:
    # live defect 2026-12-06 said '20 extracted evidence items' while the
    # audit counted 44 — 20 was just this query's LIMIT.
    n_evidence_total = db.scalar(
        select(func.count()).select_from(Evidence).where(
            Evidence.project_id == project_id)) or 0
    return {"protocol": protocol, "gap": gap, "analyses": analyses,
            "evidence": evidence, "n_evidence_total": n_evidence_total}


def _sec_abstract(m: Dict, style_hint: str) -> str:
    gap = m["gap"].gap_statement if m["gap"] else "the research gap"
    n_ev = m.get("n_evidence_total", len(m["evidence"]))
    n_an = len(m["analyses"])
    return (
        f"**Background.** {gap} "
        f"**Methods.** This study synthesizes {n_ev} extracted evidence items "
        f"from the project literature bank"
        f"{' and reports ' + str(n_an) + ' approved analysis run(s)' if n_an else ''}. "
        f"**Results.** Key patterns are summarized with source-anchored citations "
        f"in the Results section. **Conclusion.** The findings inform the "
        f"approved study protocol and identify next steps. {style_hint}"
    ).strip()


def _sec_introduction(m: Dict, style_hint: str) -> str:
    gap = m["gap"]
    gap_text = gap.gap_statement if gap else "The focal research gap."
    known = gap.known_summary if gap else ""
    unknown = gap.unknown_summary if gap else ""
    cites = "\n".join(f"- {_cite(e)}" for e in m["evidence"][:5])
    return (
        f"The present work addresses the following gap: {gap_text}\n\n"
        f"What is known: {known}\n\n"
        f"What remains unknown: {unknown}\n\n"
        f"The evidence base for this account comes from the project's extracted "
        f"literature, including:\n{cites}\n\n{style_hint}"
    ).strip()


def _sec_methods(m: Dict, style_hint: str) -> str:
    p = m["protocol"]
    if not p:
        return ("No approved protocol is linked to this manuscript yet. "
                "Attach a protocol before finalizing the Methods section.")
    secs = p.sections_dict
    measures = "\n".join(f"- {x}" for x in secs.get("measures", []))
    return (
        f"**Design.** {secs.get('design_overview', '')}\n\n"
        f"**Procedure.** {secs.get('procedure', '')}\n\n"
        f"**Measures.**\n{measures}\n\n"
        f"**Analysis plan.** {secs.get('analysis_plan', '')}\n\n{style_hint}"
    ).strip()


def _results_facts(m: Dict) -> Dict:
    """Plain facts about the approved analysis run(s), for Discussion/briefs.

    Extracts what the Discussion must actually discuss: outcome, n, R²,
    significant vs non-significant predictors, strongest correlations,
    descriptive means. The LLM brief used to carry only str(results)[:500],
    which for full_suite is outcome + the descriptive table — the
    regression never reached the model, so the Discussion honestly wrote
    that no coefficients were reported (live defect 2026-12-06).
    """
    facts: Dict = {"has_analysis": False}
    runs = m.get("analyses") or []
    if not runs:
        return facts
    run = runs[0]
    r = run.results_dict or {}
    facts["has_analysis"] = True
    facts["analysis_type"] = run.analysis_type
    facts["outcome"] = r.get("outcome")
    facts["predictors"] = list(r.get("predictors") or [])
    reg = r.get("regression") or {}
    if run.analysis_type == "regression":
        reg = r
    facts["n"] = (r.get("n") or reg.get("n")
                  or (r.get("descriptive") or {}).get("n"))
    facts["r_squared"] = reg.get("r_squared")
    sig, nonsig = [], []
    for row in reg.get("coefficients") or []:
        entry = (row.get("term"), row.get("estimate"),
                 row.get("se"), row.get("p"))
        (sig if row.get("significant_05") else nonsig).append(entry)
    facts["significant"] = [e for e in sig if e[0] != "(Intercept)"]
    facts["intercept"] = next((e for e in sig if e[0] == "(Intercept)"), None)
    facts["non_significant"] = [e for e in nonsig
                                if e[0] != "(Intercept)"]
    pairs = [(k, v) for k, v in (r.get("correlations") or {}).items()
             if not k.startswith("_") and isinstance(v, dict)]
    pairs.sort(key=lambda kv: abs(kv[1].get("r", 0)), reverse=True)
    facts["top_correlations"] = [
        (k, v.get("r"), v.get("p")) for k, v in pairs[:3]]
    desc = (r.get("descriptive") or {}).get("table") or {}
    facts["means"] = {k: v.get("mean") for k, v in desc.items()
                      if isinstance(v, dict) and v.get("mean") is not None}
    return facts


def _results_summary(m: Dict) -> str:
    """One compact factual block about the approved run(s) for LLM prompts."""
    f = _results_facts(m)
    if not f["has_analysis"]:
        return "No approved analysis run yet."
    bits = [f"Analysis ({f['analysis_type']}, n={f['n']})."]
    if f.get("outcome"):
        bits.append(f"Outcome: {f['outcome']}.")
    if f.get("predictors"):
        bits.append(f"Predictors: {', '.join(f['predictors'])}.")
    if f.get("r_squared") is not None:
        bits.append(f"OLS R² = {f['r_squared']}.")
    for term, b, se, p in f["significant"]:
        bits.append(f"Significant: {term} b = {b}, SE = {se}, {_fmt_p(p)}.")
    for term, b, se, p in f["non_significant"]:
        bits.append(f"Not significant: {term} b = {b}, {_fmt_p(p)}.")
    for k, r, p in f["top_correlations"]:
        bits.append(f"Correlation {k}: r = {r}, {_fmt_p(p)}.")
    if f.get("means"):
        means = ", ".join(f"{k} mean {round(v, 2)}"
                          for k, v in list(f["means"].items())[:6])
        bits.append(f"Descriptive means: {means}.")
    return " ".join(bits)


def _regression_lines(r: Dict) -> List[str]:
    """Render OLS coefficient rows + R² from a regression results dict."""
    parts = []
    for row in r.get("coefficients", []):
        parts.append(
            f"- {row['term']}: b = {row['estimate']}, SE = {row['se']}, "
            f"{_fmt_p(row['p'])}{' *' if row.get('significant_05') else ''}")
    if r.get("r_squared") is not None:
        parts.append(f"R² = {r.get('r_squared')}.")
    return parts


def _correlation_lines(corr: Dict, limit: int = 5) -> List[str]:
    """Render the strongest pairwise correlations (by |r|)."""
    pairs = [(k, v) for k, v in (corr or {}).items()
             if not k.startswith("_") and isinstance(v, dict)]
    pairs.sort(key=lambda kv: abs(kv[1].get("r", 0)), reverse=True)
    parts = []
    for k, v in pairs[:limit]:
        parts.append(f"- {k}: r = {v['r']}, {_fmt_p(v['p'])} (n={v['n']}).")
    return parts


def _sec_results(m: Dict, style_hint: str) -> str:
    parts = []
    for run in m["analyses"]:
        r = run.results_dict
        # Full-suite results carry n in the nested regression/descriptive
        # dicts, not at the top level.
        n = r.get("n")
        if n is None and run.analysis_type == "full_suite":
            n = ((r.get("regression") or {}).get("n")
                 or (r.get("descriptive") or {}).get("n") or "?")
        parts.append(f"**Analysis ({run.analysis_type}, n={n}).**")
        if run.analysis_type == "regression":
            parts.extend(_regression_lines(r))
        elif run.analysis_type == "full_suite":
            # One-click suite: descriptives + correlations + OLS regression.
            # The numbers live in the nested dicts — previously this branch
            # was missing entirely, so the Results section showed no numbers
            # at all for the recommended analysis type.
            reg = r.get("regression") or {}
            parts.append(f"Outcome: {r.get('outcome')} "
                         f"(predictors: {', '.join(r.get('predictors', []))}).")
            parts.extend(_regression_lines(reg))
            parts.extend(_correlation_lines(r.get("correlations") or {}))
        elif run.analysis_type == "anova":
            parts.append(
                f"- Groups {r.get('groups')}: means {r.get('means')}, "
                f"F = {r.get('F')}, {_fmt_p(r.get('p'))}, "
                f"eta² = {r.get('eta_squared')}.")
        elif run.analysis_type == "ttest":
            parts.append(
                f"- Groups {r.get('groups')}: means {r.get('means')}, "
                f"t = {r.get('t'):.3f}, {_fmt_p(r.get('p'))}, "
                f"Cohen's d = {r.get('cohens_d')}.")
        elif run.analysis_type == "chi2":
            parts.append(f"- χ² = {r.get('chi2'):.3f}, {_fmt_p(r.get('p'))}, "
                         f"Cramér's V = {r.get('cramers_v')}.")
        elif run.analysis_type == "correlation":
            parts.extend(_correlation_lines(r, limit=10))
        elif run.analysis_type == "descriptive":
            parts.append("Descriptive statistics computed (see analysis run).")
        parts.append(f"Source: analysis run `{run.id[:8]}` "
                     f"(checksum {run.dataset_checksum[:12] if run.dataset_checksum else 'n/a'}).")
    for e in m["evidence"][:5]:
        claim = e.get("claim_text", "")
        if _looks_like_citation(claim):
            # A bare reference ('Chiu, Y.-C., & Tzeng, G.-H. (1999).') is
            # not a finding — never render it as an evidence claim.
            continue
        parts.append(f"- Evidence: {claim[:200]} {_cite(e)}")
    parts.append(style_hint)
    return "\n".join(p for p in parts if p).strip()


def _sec_discussion(m: Dict, style_hint: str) -> str:
    """Discuss the ACTUAL approved results — never contradict them.

    Live defect 2026-12-06: the Discussion claimed 'the absence of
    reported regression coefficients ... means the mechanism remains
    unquantified' in the same manuscript whose Results section reported
    trust b = 0.9496, p < 0.001, R² = 0.7736. The 'unquantified' wording
    is only honest when no approved analysis exists.
    """
    gap = m["gap"].gap_statement if m["gap"] else "the focal gap"
    f = _results_facts(m)
    if not f["has_analysis"]:
        return (
            f"These results speak to the gap: {gap} No approved analysis "
            f"run exists yet, so the mechanism linking the predictors to "
            f"the outcome remains unquantified in this draft. Future work "
            f"should test the theorized mechanism under manipulated or "
            f"longitudinal conditions. {style_hint}"
        ).strip()
    sig = "; ".join(
        f"{t} (b = {b}, {_fmt_p(p)})" for t, b, _se, p in f["significant"])
    nonsig = ", ".join(t for t, _b, _se, _p in f["non_significant"])
    corr = ""
    if f["top_correlations"]:
        k, r, p = f["top_correlations"][0]
        corr = (f" The strongest association is {k} (r = {r}, "
                f"{_fmt_p(p)}).")
    r2 = (f" The model explains {f['r_squared']} of the variance "
          f"in {f['outcome']}." if f.get("r_squared") is not None else "")
    ns = (f" {nonsig} showed no significant association in the joint "
          f"model." if nonsig else "")
    return (
        f"These results speak directly to the gap: {gap} "
        f"The significant predictor(s): {sig}.{r2}{corr}{ns} "
        f"Effect directions should be interpreted as associations unless "
        f"the design supports causal inference (see protocol). "
        f"Limitations include those documented in the source studies and "
        f"the analysis cleaning report. Future work should test the "
        f"theorized mechanism under manipulated or longitudinal "
        f"conditions. {style_hint}"
    ).strip()


def _sec_conclusion(m: Dict, style_hint: str) -> str:
    return (
        f"This manuscript consolidates source-anchored evidence and approved "
        f"analyses into a draft for researcher review. No claim in this draft "
        f"extends beyond its cited source. {style_hint}"
    ).strip()


# ---------------------------------------------------------------------------
# LLM-enhanced section prose (template fallback)
# ---------------------------------------------------------------------------

_SECTION_GUIDANCE = {
    "abstract": ("Write a structured abstract (Background / Methods / Results / "
                 "Conclusion) of 150-220 words."),
    "introduction": ("Write an academic introduction: establish the research "
                     "gap, summarize what is known vs unknown, and cite the "
                     "provided evidence. 250-350 words."),
    "methods": ("Write the Methods section from the approved protocol: design, "
                "procedure, measures, analysis plan. 200-300 words."),
    "results": ("Report the analysis results factually with the exact numbers "
                "provided. Do not interpret beyond what the numbers show. "
                "200-300 words."),
    "discussion": ("Interpret the results against the research gap, note "
                   "limitations, suggest future work. 200-300 words. If a "
                   "results summary is provided, discuss its EXACT numbers — "
                   "name the significant predictors, coefficients and R² — "
                   "and NEVER write that results are unquantified or that no "
                   "coefficients were reported when a summary is present."),
    "conclusion": ("Concise conclusion: what was done, what was found, what "
                   "it means. 100-150 words."),
}


def _materials_brief(m: Dict) -> str:
    """Compact text brief of materials for the LLM prompt."""
    lines = []
    gap = m.get("gap")
    if gap is not None:
        # gap may be an ORM object or missing
        try:
            lines.append(f"Research gap: {gap.gap_statement}")
            if getattr(gap, "unknown_summary", None):
                lines.append(f"Unknown: {gap.unknown_summary}")
        except Exception:
            pass
    proto = m.get("protocol")
    if proto is not None:
        try:
            secs = proto.sections_dict or {}
            lines.append(f"Design: {secs.get('design_overview', '')}")
            lines.append(f"Procedure: {str(secs.get('procedure', ''))[:400]}")
            meas = secs.get("measures", []) or []
            lines.append("Measures: " + "; ".join(str(x)[:120] for x in meas[:6]))
        except Exception:
            pass
    for run in (m.get("analyses") or [])[:3]:
        # Compact FACTS, not str(results)[:500]: for full_suite the raw
        # dict starts with outcome + the descriptive table, so the
        # regression coefficients never reached the model — the Discussion
        # then honestly wrote that no coefficients were reported.
        lines.append(_results_summary({"analyses": [run]}))
    for e in (m.get("evidence") or [])[:8]:
        try:
            claim = str(e.get("claim_text", ""))
            if _looks_like_citation(claim):
                continue
            lines.append(
                f"Evidence: {claim[:220]} "
                f"[{(e.get('title') or '')} — {(e.get('authors') or '')}]")
        except Exception:
            pass
    return "\n".join(lines)[:4000]


def _llm_section(name: str, m: Dict, style_hint: str) -> str:
    """Generate one section via LLM. Raises on any failure (caller falls back)."""
    from app.core.llm import complete
    guidance = _SECTION_GUIDANCE.get(name, "Write this manuscript section.")
    brief = _materials_brief(m)
    prompt = (
        f"You are an academic writing assistant. {guidance}\n\n"
        f"PROJECT MATERIALS (use ONLY these — never invent):\n{brief}\n\n"
        f"Style: {style_hint}\n\n"
        "STRICT RULES:\n"
        "- Use ONLY the facts, numbers, and claims in the materials above.\n"
        "- Never invent citations, author names, statistics, or findings.\n"
        "- Mark uncertainty where the materials are thin.\n"
        "- Plain academic prose, no markdown headings, no bullet lists."
    )
    return complete(
        prompt,
        system="You write precise academic prose grounded strictly in provided "
               "materials. You never fabricate.",
        max_tokens=1200, temperature=0.5)


_BUILDERS = {
    "abstract": _sec_abstract,
    "introduction": _sec_introduction,
    "methods": _sec_methods,
    "results": _sec_results,
    "discussion": _sec_discussion,
    "conclusion": _sec_conclusion,
}


def _build_section(name: str, m: Dict, hint: str) -> tuple[str, str]:
    """Build one section: LLM when configured, else template.

    Returns (text, provenance) where provenance is 'llm' or 'template'.
    An LLM section that ends mid-sentence (provider-side cut — observed
    live 2026-12-06) is NOT stored verbatim: if it cannot be completed
    by cutting back to the last full sentence, the deterministic template
    is used instead, so no generated section ever ends mid-sentence.
    """
    from app.core import llm as _llm
    if _llm.is_configured():
        try:
            text = _llm_section(name, m, hint)
            completed = _ensure_complete(text)
            if completed is not None:
                return completed, "llm"
            log.warning("LLM section '%s' ended mid-sentence and could not "
                        "be completed; using template.", name)
        except Exception as exc:
            log.warning("LLM section '%s' failed (%s); using template.", name,
                        exc)
    template = _BUILDERS[name](m, hint)
    return _ensure_complete(template) or template, "template"


def draft_manuscript(db: Session, project_id: str,
                     task_id: str | None = None,
                     protocol_id: str | None = None,
                     title: str | None = None,
                     sections: List[str] | None = None,
                     style_profile: Dict | None = None) -> Dict:
    """Draft manuscript sections strictly from project materials."""
    sections = [s for s in (sections or WRITABLE_SECTIONS)
                if s in _BUILDERS]
    if not sections:
        raise ValueError(f"No valid sections. Choose from {WRITABLE_SECTIONS}.")
    materials = _gather_materials(db, project_id, protocol_id)
    # evidence dicts for citation rendering — with REAL paper metadata.
    # Live defect 2026-12-06: citations rendered the 'source-unknown'
    # placeholder and titles cut mid-word; one evidence bullet was only a
    # bare citation. Rows that are only a citation are dropped here (the
    # LLM brief, Results and appendix never see them), and links resolve
    # through the paper row (source_link / DOI) instead of the placeholder.
    ev_dicts = []
    for e in materials["evidence"]:
        from app.models.schemas import Paper as _Paper
        p = db.get(_Paper, e.paper_id)
        if _looks_like_citation(e.claim_text or ""):
            continue
        ev_dicts.append({
            "claim_text": e.claim_text,
            "title": p.title if p else "",
            "authors": _short_authors(p.author_list) if p else "",
            "source_link": _resolve_source_link(e, p),
            "page_number": e.page_number,
        })
    materials["evidence"] = ev_dicts

    if style_profile is None:
        # Tone learning (Round 5k): drafting always uses the LATEST saved
        # profile for the project, even when the caller passes none
        # (e.g. the standalone draft form with a stale/empty session).
        try:
            from app.agents import agent8_memory as agent8
            saved = agent8.get_latest_decision(db, project_id,
                                               "style_profile")
            if saved:
                style_profile = saved["details"]
        except Exception:
            log.warning("Could not load saved style profile", exc_info=True)
    hint = _style_hint(style_profile)
    built: Dict[str, str] = {}
    provenance: Dict[str, str] = {}
    for name in sections:
        text, prov = _build_section(name, materials, hint)
        built[name] = text
        provenance[name] = prov
    n_llm = sum(1 for v in provenance.values() if v == "llm")
    if n_llm:
        log.info("Manuscript sections via LLM: %d/%d", n_llm, len(sections))
    evidence_map = [{
        "section": name,
        # 'citations' stays as real URLs: advance_to_final_audit maps them
        # back to paper ids. 'citation_labels' is the human-readable form
        # shown in the appendix / UI — never a 'source-unknown' pointer.
        "citations": [e["source_link"] for e in ev_dicts[:5]
                      if e["source_link"]],
        "citation_labels": [_citation_label(e) for e in ev_dicts[:5]],
    } for name in sections]

    row = Manuscript(
        project_id=project_id, task_id=task_id, protocol_id=protocol_id,
        title=title or f"Draft manuscript ({len(sections)} sections)",
        sections=json.dumps(built),
        style_profile=json.dumps({**(style_profile or {}),
                                  "_section_provenance": provenance}),
        evidence_map=json.dumps(evidence_map),
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    log.info("Manuscript %s drafted (%d sections)", row.id[:8], len(sections))
    return get_manuscript_dict(row.id, db)


def get_manuscript_dict(manuscript_id: str, db: Session) -> Dict:
    ms = db.get(Manuscript, manuscript_id)
    if ms is None:
        raise ValueError(f"Unknown manuscript id: {manuscript_id}")
    return {
        "id": ms.id, "project_id": ms.project_id,
        "task_id": ms.task_id, "protocol_id": ms.protocol_id,
        "title": ms.title, "sections": ms.sections_dict,
        "style_profile": ms.style_dict, "evidence_map": ms.evidence_list,
        "docx_path": ms.docx_path, "approval_status": ms.approval_status,
        "researcher_note": ms.researcher_note,
        "created_at": ms.created_at,
    }


def list_manuscripts(db: Session, project_id: str | None = None,
                     task_id: str | None = None,
                     limit: int = 100) -> List[Manuscript]:
    stmt = select(Manuscript).order_by(Manuscript.created_at.desc())
    if project_id:
        stmt = stmt.where(Manuscript.project_id == project_id)
    if task_id:
        stmt = stmt.where(Manuscript.task_id == task_id)
    return list(db.scalars(stmt.limit(limit)).all())


def export_docx(manuscript_id: str, db: Session) -> str:
    """Export the manuscript to a Word .docx file."""
    try:
        from docx import Document
        from docx.shared import Pt
    except ImportError as exc:
        raise RuntimeError(
            "python-docx is required: pip install python-docx") from exc
    ms = db.get(Manuscript, manuscript_id)
    if ms is None:
        raise ValueError(f"Unknown manuscript id: {manuscript_id}")

    MANUSCRIPT_DIR.mkdir(parents=True, exist_ok=True)
    doc = Document()
    doc.add_heading(ms.title, level=0)
    for name, text in ms.sections_dict.items():
        doc.add_heading(name.capitalize(), level=1)
        # Convert markdown links [t](u) to "t (u)" for Word.
        plain = re.sub(r"\[([^\]]+)\]\(([^)]+)\)", r"\1 (\2)", text)
        for para in plain.split("\n\n"):
            para = para.strip()
            if not para:
                continue
            if para.startswith("- "):
                doc.add_paragraph(para[2:], style="List Bullet")
            elif para.startswith("**") and para.endswith("**"):
                p = doc.add_paragraph()
                run = p.add_run(para.strip("*"))
                run.bold = True
            else:
                doc.add_paragraph(para)
    # Evidence appendix — human-readable citations, never raw placeholder
    # links (live defect 2026-12-06: every line read 'source-unknown#page=N').
    doc.add_heading("Evidence appendix", level=1)
    for item in ms.evidence_list:
        labels = item.get("citation_labels") or []
        if labels:
            doc.add_paragraph(f"{item['section']}: " + "; ".join(labels))
        else:
            doc.add_paragraph(
                f"{item['section']}: " + "; ".join(item.get("citations", [])))
    path = str(MANUSCRIPT_DIR / f"{manuscript_id}.docx")
    doc.save(path)
    ms.docx_path = path
    db.commit()
    log.info("Manuscript %s exported to %s", manuscript_id[:8], path)
    return path


def review_manuscript(db: Session, manuscript_id: str, approved: bool,
                      note: str = "") -> Manuscript:
    """Researcher approve/reject a manuscript draft (gates release)."""
    ms = db.get(Manuscript, manuscript_id)
    if ms is None:
        raise ValueError(f"Unknown manuscript id: {manuscript_id}")
    ms.approval_status = "approved" if approved else "rejected"
    ms.researcher_note = note
    db.commit()
    db.refresh(ms)
    if approved:
        # Tone learning (Round 5k): approved text is the strongest tone
        # signal — fold the manuscript into the project's style profile
        # so the agent keeps learning the client's voice over time.
        refresh_style_profile(db, ms.project_id, "manuscript_approved",
                              task_id=ms.task_id)
    return ms
