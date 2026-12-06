# Platform Improvement Notes — Client Dry Run (2026-10-13)

Collected during the end-to-end client dry run ("Trust and acceptance of AVs
among vulnerable road users", 9 client papers).

## ✅ IMPLEMENTED 2026-10-13 (~17:00 PKT)

### 1. Agent 4 measurement model: evidence-grounded constructs (was HIGH)
**Was:** `_keywords(gap_text)` picked top-4 frequent words → "atheoretical",
"base", "objectives", "invoke".
**Now:** `extract_constructs()` mines the gap statement + unknown summary +
supporting-evidence titles against `CONSTRUCT_VOCABULARY` (13 canonical
constructs derived from the validated scale library + literature). Only
vocabulary constructs can surface; junk-only input returns [] → honest
"focal construct" placeholder. Client case now yields: perceived risk,
technology acceptance, behavioral intention, trust.
**Tests:** 4 in `tests/test_agent4_improvements.py`.

### 2. Regenerate protocol workflow (was MEDIUM)
**Was:** rejecting a protocol stalled the pipeline — no way forward.
**Now:** `agent4.regenerate_protocol()` + `POST /design/protocols/{id}/regenerate`
+ "🔄 Regenerate" expander in the Protocols tab (optional explicit constructs,
design-type override). Old row marked `superseded` (never deleted — revision
history preserved); new protocol starts `pending` through the normal approval
gate. Works for rejected AND approved-but-weak protocols, no pipeline restart.
**Tests:** 3 in `tests/test_agent4_improvements.py`.

## ✅ IMPLEMENTED 2026-10-13 — Round 2: all 5 deep improvements

### 1. Agent 5: real inferential stats + one-click suite
- New `anova` handler (one-way ANOVA with eta-squared) and `full_suite`
  (descriptives + correlation matrix + OLS regression with auto-detected
  outcome via name hints).
- UI: column **dropdowns** (read from the uploaded CSV header) instead of
  manual typing; multiselect for correlations/predictors.

### 2. Agent 11: concept-level journal scoring
- Replaced naive word-overlap with concept-level scoring: exact phrase =
  1.0, all-words = 0.7, partial = 0.3·fraction; phrase-IDF weighted;
  power-calibrated for confident display. Client query now: TR Part F 53%
  (#1, correct), JSR 51%, AAP 45% — ranking fixed AND scores confident.

### 3. UX: standalone vs task-linked confusion fixed
- `task_link_banner()` on tabs 5–9: active task → blue banner pointing to
  the task-linked flow.
- Sections relabeled: "🔗 Advance pipeline (task-linked)" vs
  "🔬 … (standalone exploration)".

### 4. Evidence: bulk verification
- `POST /extraction/evidence/bulk-verify` + `bulk_set_verification_state()`
  (defaults to only flipping `unverified` → never silently un-rejects).
- UI: per-paper "✔ Verify all N unverified" button + progress caption.

### 5. LLM layer (provider-agnostic, safe fallback)
- New `app/core/llm.py`: OpenAI-compatible client (`LLM_API_KEY`,
  `LLM_BASE_URL` default token.sensenova.ai/v1, `LLM_MODEL` default
  sensenova-6.8-flash-lite). `is_configured()` gates everything; key never
  logged/persisted/returned.
- Agent 4: LLM-generated RQs/hypotheses naming actual constructs
  (`_llm_rqs_and_hypotheses`), template fallback.
- Agent 6: LLM section prose from materials only
  (`_llm_section` + `_build_section`), per-section provenance
  (`llm`/`template`) stored in the manuscript.
- `GET /llm/status` + sidebar indicator (🤖 LLM: active/off).

**Tests:** 21 passing (`tests/test_agent4_improvements.py` + `tests/test_round2_improvements.py`).

## 3. (future runs…)

## ✅ IMPLEMENTED 2026-12-06 — Round 5: delivery-day hardening

### 1. Agent 2: methodology picker reports the paper's OWN method (was HIGH)
**Was:** the "method" field showed a citation ("Chiu & Tzeng 1999") — the top
vector hit for the methodology query was a literature-review passage about
another study's method.
**Now:** candidates are scored by method-signal sentences minus a
citation-density penalty; within the winner, method-signal sentences are
preferred over citation-led ones. Sentence splitting no longer breaks on
"et al." citations.
**Tests:** 5 in `tests/test_round5_delivery.py`.

### 2. Agent 3: junk keyword gaps gone (was HIGH)
**Was:** "Thin empirical coverage of 'theoretical'" / "'laws'" — generic
academic-discourse words became gap themes; the researcher rejected 4 of 5
gaps live (2026-11-15).
**Now:** `_THEME_DENYLIST` (theory/framework/model/laws/reflect/effect/
association/methodology/…) is skipped when building themes. Real themes
(trust, electric, …) still surface.
**Tests:** 2 in `tests/test_round5_delivery.py`.

### 3. Agent 6: Results section renders numbers for full_suite + anova (was HIGH)
**Was:** `_sec_results` had no branch for `full_suite` (the recommended
one-click analysis) or `anova` — the manuscript Results section showed only
a header + source line, no statistics.
**Now:** full_suite renders the nested OLS coefficients + R² + strongest
correlations; anova renders F/p/eta². The `n=?` header for full_suite is
fixed in both the section and the LLM materials brief.
**Tests:** 3 in `tests/test_round5_delivery.py`.

### 4. Honest LLM status (was MEDIUM)
**Was:** the sidebar said "LLM: active" while SenseNova was returning empty
responses and 90s timeouts — failures were invisible.
**Now:** `app/core/llm.py` records the last failure (message + UTC time) on
every failure path and clears it on success; `GET /llm/status` exposes
`last_error`/`last_error_at`; the sidebar shows a warning when the endpoint
is failing. Fallbacks are unchanged (retry once → templates).
**Tests:** 3 in `tests/test_round5_delivery.py`.

### 5. DOI source links + UI labels (was LOW)
- `upsert_paper` derives `https://doi.org/<doi>` when a DOI exists but no
  source link was given — manual uploads never sent one, so paper cards had
  no working "Open source" link. **Tests:** 2.
- Header caption no longer says "Phase 1 — Literature-bank MVP" (all 3
  phases are complete); `status_badge` deduped, "fail" is now red; the
  `/` endpoint reports "1–3 complete".
- Docs: cheatsheet corrected (regenerate button exists; journal DB now has
  48 journals incl. transport), README gained a Windows (PowerShell)
  quickstart, LLM `.env` notes, and an updated roadmap.

### 6. Floating RAG assistant (new)
Top-right "💬 Ask the assistant" popover in the Streamlit UI + `POST
/assistant/chat`. Retrieval over the repo's own docs (README, cheatsheet,
IMPROVEMENTS.md, implementation plan, agent docstrings) plus a hand-written
demo FAQ; stdlib TF-IDF-style scoring, no new dependency. Answers via the
existing LLM client with retrieved context; LLM off/unreachable → template
answer built from the retrieved chunks, labelled honestly.
**Tests:** 9 in `tests/test_round5_delivery.py` (+ live smoke test of the
endpoint: template answer with FAQ sources, empty question → 400).

### 7. Screenshot OCR fallback (Round 5e, 2026-12-06)
The chat model is text-only, so screenshots are read with **local Tesseract
OCR** instead of vision: `app/screenshot_ocr.py` extracts the text on the
user's own PC (the image never leaves the machine), the UI shows the
extracted text for checking, and only the text is sent to `POST
/assistant/chat` (`screenshot_text`), where it steers retrieval AND is
passed to the LLM. Fallback chain: OCR text → (OCR unavailable) the answer
says plainly the image can't be seen and asks for the visible text pasted
in. The binary is located via `shutil.which("tesseract")`, falling back to
the standard Windows install folders (`C:\Program Files\Tesseract-OCR\…`)
when the installer didn't add it to PATH; every failure returns a
human-readable note instead of crashing. Tesseract is already installed on
the user's Windows PC (Unified News API project), so no install is needed
there. **Tests:** mocked-engine success path, missing-binary + missing-
library + blank-image cases, retrieval/prompt wiring (real-binary tests
are skip-guarded and run where Tesseract exists).
**Order changed in Round 5f (§8): vision is tried FIRST, OCR is the
automatic fallback.**

### 8. SenseNova vision-first screenshot chain (Round 5f, 2026-12-06)
SenseNova's own API guide (OpenSenseNova/SenseNova6.8 API.md, §7) says
sensenova-6.8-flash-lite accepts OpenAI Vision-compatible image input (URL
+ Base64) — confirmed from public docs 2026-12-06 — but the model is a
preview and the endpoint has been flaky (empty responses, 90s timeouts),
so the code proves vision at runtime only, never from docs: `POST
/assistant/chat-image` sends the screenshot to the chat-completions
endpoint as `image_url` content (new `llm.complete_with_image()`, sharing
the retry + error-recording path with `complete()`; images downscaled to
1568px JPEG first). On ANY vision failure — no key, API error, images
unsupported, timeout, empty reply, or "no readable text" — it
automatically falls back to local Tesseract OCR; the user does nothing.
The response reports `screenshot_method` ("sensenova-vision" / "ocr" /
"none") and the UI shows it under each answer ("📷 Screenshot read via:
…") plus the extracted/described text. **Tests:** vision payload shape,
vision failure, image downscale, vision note, endpoint vision-success /
vision→OCR / both-fail / no-key-skips-vision / non-image-400. Also fixed
a leaked test env var (the Round 4 dotenv test left `LLM_MODEL=test-model`
in `os.environ` for later tests).

**Tests:** 92 passing, 2 skipped (47 before Round 5 + 45 new; the 2
skipped are real-binary OCR tests that run where Tesseract exists).

**Tests:** 71 passing (47 before Round 5 + 24 new).

### 9. Automatic tone learning (Round 5k, 2026-12-06)
The style profile used to be static: quantified once by `build_style_profile()` and written only through the explicit POST /writing/style-profile endpoint. Now the agent LEARNS the client's tone over time. Every paper added to the bank (`POST /discovery/papers/manual` — the single-add and bulk-upload funnel) recomputes the stored profile from the expanded corpus (trigger "papers_added", 120s cooldown so a bulk upload pays for at most one recompute per burst; the UI also fires one trailing rebuild at the end of a batch). Approving a manuscript folds its text into the profile (`review_manuscript`, trigger "manuscript_approved") — approved text is the strongest tone signal. Each save is a version (Agent 8 decision, type "style_profile"); `GET /writing/style-profile/{project_id}` returns the current profile + version history (trigger, counts, key numbers), and `POST /writing/style-profile/{project_id}/rebuild` is the one-time rebuild for existing projects. Drafting always uses the LATEST profile: the supervisor already read the latest decision, and `draft_manuscript()` now falls back to it when the caller passes none. Safety: corpus-size gate (≥200 words) + sanity gate (sentence length 3–80, rates 0–1000) + never-raises refresh — a bad/empty recompute keeps the previous version. The Streamlit "Style profile" expander shows the current profile, last-updated time, what it learned from, version history, and a Rebuild button. This is still NOT model fine-tuning: the profile is a measured style guide that steers generation.

**Tests:** 156 passing, 2 skipped (140 before Round 5k + 16 new).
