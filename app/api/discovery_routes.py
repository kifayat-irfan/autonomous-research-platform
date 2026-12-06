"""Agent 1 API: literature discovery, OA download, manual PDF upload."""
import shutil
from pathlib import Path

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from sqlalchemy.orm import Session

from app.agents import agent6_writing as agent6
from app.agents.agent1_discovery import (
    check_open_access_and_download,
    run_discovery,
)
from app.core.config import PDF_DIR
from app.core.database import get_db
from app.models.schemas import DiscoveryRequest, PaperOut
from app.services import paper_service

router = APIRouter(prefix="/discovery", tags=["discovery"])


@router.post("/search", response_model=dict)
def search_papers(payload: DiscoveryRequest, db: Session = Depends(get_db)):
    """Run Agent 1 discovery and persist deduplicated paper records."""
    papers = run_discovery(
        query=payload.query,
        limit=payload.limit,
        sources=payload.sources,
        download_pdfs=payload.download_pdfs,
    )
    saved = [
        paper_service.upsert_paper(db, p, project_id=payload.project_id)
        for p in papers
    ]
    return {
        "query": payload.query,
        "sources": payload.sources,
        "count": len(saved),
        "need_upload": sum(1 for p in saved if p.status == "needs_pdf_upload"),
        "papers": [PaperOut.model_validate(p).model_dump() for p in saved],
    }


@router.get("/papers", response_model=list[PaperOut])
def get_papers(project_id: str | None = None,
               status: str | None = None,
               db: Session = Depends(get_db)):
    """List papers in the bank, optionally filtered by project/status."""
    rows = paper_service.list_papers(db, status=status, project_id=project_id)
    return [PaperOut.model_validate(r).model_dump() for r in rows]


@router.get("/papers/{paper_id}/pdf")
def get_paper_pdf(paper_id: str, db: Session = Depends(get_db)):
    """Serve a paper's uploaded PDF so evidence links open the real document.

    Uses inline disposition (not attachment) so the browser's PDF viewer
    opens it directly and the #page= fragment jumps to the evidence page.
    """
    from fastapi.responses import FileResponse
    paper = paper_service.get_paper(db, paper_id)
    if paper is None or not paper.pdf_path:
        raise HTTPException(status_code=404, detail="PDF not found")
    p = Path(paper.pdf_path)
    if not p.exists():
        raise HTTPException(status_code=404, detail="PDF file missing")
    return FileResponse(
        str(p), media_type="application/pdf",
        headers={"Content-Disposition": f'inline; filename="{paper_id}.pdf"'})


@router.delete("/papers", response_model=dict)
def clear_papers(project_id: str, db: Session = Depends(get_db)):
    """Delete ALL papers (PDFs + evidence) in a project. Destructive — confirm in UI."""
    n = paper_service.clear_project_papers(db, project_id)
    return {"deleted": n, "project_id": project_id}


@router.delete("/papers/{paper_id}", response_model=dict)
def delete_paper(paper_id: str, db: Session = Depends(get_db)):
    """Delete one paper, its PDF file and its evidence items."""
    if not paper_service.delete_paper(db, paper_id):
        raise HTTPException(status_code=404, detail="Paper not found")
    return {"deleted": paper_id}


@router.post("/papers/{paper_id}/download", response_model=PaperOut)
def download_oa_pdf(paper_id: str, db: Session = Depends(get_db)):
    """(Re)attempt the legal OA PDF download for a paper."""
    paper = paper_service.get_paper(db, paper_id)
    if paper is None:
        raise HTTPException(status_code=404, detail="Paper not found")
    record = {
        "doi": paper.doi, "title": paper.title, "oa_url": paper.oa_url,
        "pdf_path": None, "status": paper.status, "source_api": paper.source_api,
        "source_link": paper.source_link,
    }
    updated = check_open_access_and_download(record, str(PDF_DIR))
    paper.oa_url = updated["oa_url"]
    if updated.get("pdf_path"):
        paper.pdf_path = updated["pdf_path"]
    paper_service.set_status(db, paper, updated["status"])
    return PaperOut.model_validate(paper)


@router.post("/papers/extract-metadata", response_model=dict)
def extract_paper_metadata(file: UploadFile = File(...)):
    """Extract title/authors/journal/year/DOI from an uploaded PDF.

    Used to pre-fill the manual-paper form; the user can edit everything.
    """
    from app.services import metadata_extraction
    import tempfile, os
    if not file.filename or not file.filename.lower().endswith(".pdf"):
        raise HTTPException(status_code=400, detail="Only .pdf files are accepted")
    with tempfile.NamedTemporaryFile(suffix=".pdf", delete=False) as tmp:
        shutil.copyfileobj(file.file, tmp)
        tmp_path = tmp.name
    try:
        return metadata_extraction.extract_metadata(tmp_path)
    except Exception as exc:
        raise HTTPException(status_code=422,
                            detail=f"Could not read PDF: {exc}") from exc
    finally:
        os.unlink(tmp_path)


@router.post("/papers/manual", response_model=PaperOut)
def add_paper_manual(
    project_id: str = Form(...),
    title: str = Form(...),
    authors: str = Form(""),
    journal: str = Form(""),
    year: int | None = Form(None),
    doi: str = Form(""),
    source_link: str = Form(""),
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
):
    """Manually add a paper (e.g. the researcher's own publications) with its PDF.

    Used to build a curated evidence base — e.g. training the agent on the
    client's own papers. Deduplicates against existing records.
    """
    if not file.filename or not file.filename.lower().endswith(".pdf"):
        raise HTTPException(status_code=400, detail="Only .pdf files are accepted")
    paper = paper_service.upsert_paper(db, {
        "doi": doi or None,
        "title": title.strip(),
        "authors": [a.strip() for a in authors.split(",") if a.strip()],
        "journal": journal or None,
        "year": year,
        "source_api": "manual_upload",
        "source_link": source_link or None,
        "status": "needs_pdf_upload",
    }, project_id=project_id)
    _store_pdf_file(paper.id, file)
    paper.pdf_path = str(Path(PDF_DIR) / f"{paper.id}.pdf")
    paper_service.set_status(db, paper, "pdf_acquired")
    # Tone learning (Round 5k): the new paper joins the style corpus.
    # The refresh itself never raises and is cooldown-guarded, so a bulk
    # upload pays for at most one recompute per burst (the UI also calls
    # the rebuild endpoint once at the end of a batch).
    agent6.refresh_style_profile(db, project_id, "papers_added")
    return PaperOut.model_validate(paper)


def _store_pdf_file(paper_id: str, file: UploadFile) -> None:
    """Save an uploaded PDF after validating its magic bytes."""
    dest = Path(PDF_DIR) / f"{paper_id}.pdf"
    with open(dest, "wb") as out:
        shutil.copyfileobj(file.file, out)
    with open(dest, "rb") as f:
        if not f.read(5).lstrip().startswith(b"%PDF"):
            dest.unlink(missing_ok=True)
            raise HTTPException(status_code=400, detail="Uploaded file is not a PDF")


@router.post("/papers/{paper_id}/upload-pdf", response_model=PaperOut)
def upload_pdf(paper_id: str, file: UploadFile = File(...),
               db: Session = Depends(get_db)):
    """Manual PDF upload for papers stuck in `needs_pdf_upload`.

    Accepts only real PDF files; stores under data/pdfs/<paper_id>.pdf.
    """
    paper = paper_service.get_paper(db, paper_id)
    if paper is None:
        raise HTTPException(status_code=404, detail="Paper not found")
    if not file.filename or not file.filename.lower().endswith(".pdf"):
        raise HTTPException(status_code=400, detail="Only .pdf files are accepted")
    _store_pdf_file(paper_id, file)
    paper.pdf_path = str(Path(PDF_DIR) / f"{paper_id}.pdf")
    paper_service.set_status(db, paper, "pdf_acquired")
    return PaperOut.model_validate(paper)
