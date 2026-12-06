# Research Platform — UI/API Contract (for React rebuild)

Source of truth: `~/workspace/research_platform/ui/app.py` (1,775 lines, read in full),
`app/models/schemas.py` (ORM + Pydantic), `app/api/*.py` (route signatures) and
`app/agents/supervisor.py` (phase machine + exact error strings).
**Do not modify repo files.** Base URL: `http://localhost:8000` by default
(`BACKEND_URL` env). All API paths below are relative to the API root
`/api` — i.e. UI helper `api_url(path)` = `{backend_url}/api{path}`.
`backend_url` is editable in the sidebar and stored in client session state
(default `BACKEND_URL` env or `http://localhost:8000`).

## 0. Global client conventions

| Helper | Behaviour |
|---|---|
| `api_get(path, params?)` | `GET`, timeout 60 s. On ANY failure shows `Backend GET {path} failed: {exc}` and returns `null`. Callers treat `null` as empty (`or []` / `or {}`). |
| `api_post(path, json?/files?/params?/data?)` | `POST`, timeout 300 s. On HTTP error shows `Backend POST {path} failed ({status}): {detail}` where `detail` = response JSON `detail` field (fallback: first 300 chars of body). On network error shows `Backend POST {path} failed: {exc}`. Returns `null` on failure. |
| `api_delete(path, params?)` | `DELETE`, timeout 120 s. Same error format with `DELETE`. Returns `null` on failure. |
| `api_post_rerun(path, **kw)` | POST, then **rerun/reload ONLY on success** (non-null return). On failure NO rerun, so the error banner stays visible. **Error-display rule (Round 5h lesson): backend errors must stay visible — never reload/redirect after a failed call.** This helper is used for all supervisor advance/approve/resume/retry actions and gap/protocol review. Plain `api_post` + explicit `st.rerun()` is used elsewhere (only after a truthy result). |
| No auth | No tokens/headers anywhere. No PATCH helper exists in the UI (see §13 mismatch). |

### 0.1 `status_badge(status)` — colour map (Streamlit `:colour[text]`)

| Status | Colour | Status | Colour |
|---|---|---|---|
| `metadata_only`, `queued`, `machine_extracted`, `unverified`, `pending`, `pending_search` | gray | `oa_url_found`, `running` | blue |
| `pdf_acquired`, `full_text_parsed`, `verified`, `researcher_approved`, `challenged_pass`, `approved`, `pass` | green | `needs_pdf_upload`, `needs_approval`, `needs_review`, `needs_gap_approval`, `needs_protocol_approval` | orange |
| `extraction_failed`, `restricted`, `failed`, `rejected`, `challenged_disproved`, `blocked`, `fail` | red | anything else | gray (default) |

Note: `needs_analysis_approval` and `needs_manuscript_approval` are NOT in the map → render gray. Badge text is the raw status string.

### 0.2 Link rules (compulsory provenance)

- `source_link_md(label, url)`: `[label](url)` if url else plain label.
- `evidence_url(item, paper_id?)`: first `source_url` then `source_pointer` if it starts with `http://`/`https://`; else fallback `GET /api/discovery/papers/{paper_id}/pdf#page={page_number}` (paper's own PDF served inline by backend, `#page=` fragment jumps to the evidence page). Never render a bare relative pointer like `source-unknown#page=8`.
- Every paper card, evidence entry and task log renders a clickable external source link (DOI / PubMed / publisher page).
- IDs are shown truncated to first 8 chars in UI (`task_id[:8]`, `id[:8]`); full UUIDs go in API calls.

### 0.3 Common vocabularies (from `schemas.py`)

- Paper statuses: `metadata_only`, `oa_url_found`, `pdf_acquired`, `full_text_parsed`, `needs_pdf_upload`, `extraction_failed`, `restricted`.
- Task statuses: `queued`, `running`, `needs_pdf_upload`, `needs_approval`, `needs_gap_approval`, `needs_protocol_approval`, `needs_analysis_approval`, `needs_manuscript_approval`, `blocked`, `verified`, `failed`.
- Gap types: `theoretical`, `empirical`, `population`, `methodological`. Gap verification: `unverified`, `challenged_pass`, `challenged_disproved`. Researcher decision: `pending`, `approved`, `rejected`. Design types: `survey`, `experimental`, `observational`, `mixed_methods`. Audit severity: `high`, `medium`, `low`. Audit overall: `pass`, `fail`, `blocked`. Novelty: `pending_search`, `challenged_pass`, `challenged_disproved`.
- Analysis types: `descriptive`, `ttest`, `anova`, `chi2`, `correlation`, `regression`, `full_suite`. Screening decisions: `include`, `exclude`, `maybe`. RoB ratings: `low`, `some_concerns`, `high`. Review stages: `title_abstract`, `full_text`.
- Verification states: `machine_extracted`, `needs_review`, `verified`, `rejected`, `researcher_approved`, `unverified`.

## 1. Response schemas (`*Out` models)

All `*Out` models use `from_attributes=True`. `datetime`/`date` fields are ISO strings on the wire. `list`/`dict` JSON-stored columns are parsed from JSON strings server-side.

### PaperOut
| Field | Type | Notes |
|---|---|---|
| `id` | string (UUID) | |
| `doi` | string \| null | |
| `title` | string | |
| `authors` | string[] \| null | stored as JSON string in DB, parsed |
| `journal` | string \| null | |
| `pub_date` | date \| null | |
| `pub_year` | int \| null | derived from `pub_date` |
| `abstract` | string \| null | |
| `oa_url` | string \| null | legal open-access PDF URL |
| `pdf_path` | string \| null | server-local path; UI shows only basename (`split('/')[-1]`) |
| `status` | string | paper status vocab (§0.3) |
| `source_api` | string \| null | e.g. `semantic_scholar`, `pubmed`, `manual_upload` |
| `source_link` | string \| null | compulsory functional source link |
| `project_id`, `task_id` | string \| null | |
| `created_at` | datetime \| null | |

### EvidenceOut
| Field | Type |
|---|---|
| `id`, `paper_id` | string |
| `project_id`, `task_id` | string \| null |
| `claim_text` | string |
| `objective`, `method` | string \| null |
| `sample_size` | string \| null |
| `page_number` | int \| null |
| `paragraph_quote` | string \| null |
| `source_url` | string \| null |
| `verification_state` | string |
| `created_at` | datetime \| null |

### TaskOut
| Field | Type |
|---|---|
| `task_id` | string (UUID; note: field is `task_id`, not `id`) |
| `agent_name` | string (default `"supervisor"`) |
| `query` | string |
| `project_id` | string \| null |
| `status` | string (task vocab) |
| `limit` | int (default 10) |
| `sources` | string[] \| null (JSON-parsed; default `["semantic_scholar","pubmed"]`) |
| `execution_log` | string (default `""`) |
| `error` | string \| null |
| `duration_seconds` | float \| null |
| `started_at`, `finished_at`, `created_at` | datetime \| null |

### ProjectOut
`id: string`, `name: string`, `description: string|null`, `keywords: string[]|null` (JSON-parsed), `status: string` (default `"active"`), `created_at: datetime|null`.

### DecisionOut
`id: string`, `project_id: string`, `task_id: string|null`, `decision_type: string`, `details: object` (default `{}`, JSON-parsed), `user_approved: bool`, `evidence_link: string|null`, `created_at: datetime|null`.

### ActivityOut
`id: string`, `project_id: string`, `task_id: string|null`, `agent_name: string`, `action: string`, `evidence_link: string|null`, `created_at: datetime|null`.

### GapBriefOut
| Field | Type |
|---|---|
| `id`, `project_id` | string |
| `task_id` | string \| null |
| `gap_statement` | string |
| `gap_type` | string (gap-type vocab) |
| `known_summary`, `unknown_summary` | string \| null |
| `supporting_evidence` | list (JSON-parsed; items `{paper_id, title, source_link, page_number}`) |
| `counter_search_query` | string \| null |
| `counter_search_results` | list (items `{title, doi, source_link, source_api, relevance_note}`) |
| `importance_score`, `feasibility_score` | int \| null (displayed `/10`) |
| `verification_status` | string |
| `researcher_decision` | string (`pending`/`approved`/`rejected`) |
| `researcher_note` | string \| null |
| `design_type` | string \| null |
| `created_at` | datetime \| null |

### ProtocolOut
`id, project_id: string`; `task_id: string|null`; `gap_id: string`; `design_type: string`; `title: string`; `research_questions: string[]`; `hypotheses: string[]`; `sections: object` (dict name→text-or-list); `measurement_model: list` (items `{construct, scale_name, provenance: "validated"|other, citation?, source_link?, usage_note?}`); `ethics_checklist: list` (items `{item, detail}`); `approval_checkpoint: object` (`{required: bool, message: string}`); `approval_status: string` (`pending`/`approved`/`rejected`; regenerated old row becomes `superseded`); `researcher_note: string|null`; `created_at: datetime|null`.

### AuditReportOut / AuditFlagOut
AuditReportOut: `id, project_id: string`; `task_id, protocol_id: string|null`; `overall_status: string` (`pass`/`fail`/`blocked`); `summary: object` (keys: `flags_high`, `flags_medium`, `flags_low`, `papers_audited`, `evidence_unverified`, `evidence_items`); `flags: AuditFlagOut[]`; `created_at: datetime|null`.
AuditFlagOut: `id: string`; `severity: string` (`high`/`medium`/`low`); `category: string`; `claim_text, expected, found, passage_text: string|null`; `page_number: int|null`; `source_link: string|null`; `status: string` (default `"open"`, becomes `"resolved"`).

### AnalysisRunOut
`id, project_id: string`; `task_id, protocol_id: string|null`; `dataset_name: string|null`; `dataset_checksum: string|null` (UI shows first 16 chars + `…`); `analysis_type: string`; `analysis_config: object`; `cleaning_report: object` (key used: `n_rows_clean`); `results: object`; `script_path: string|null` (server path; script fetched via separate GET, not in model); `approval_status: string`; `researcher_note: string|null`; `created_at: datetime|null`. Note: ORM also has `dataset_path`, `script_text`, `log` — NOT in the Out model.

### ManuscriptOut
`id, project_id: string`; `task_id, protocol_id: string|null`; `title: string`; `sections: object` (name→markdown text); `style_profile: object`; `evidence_map: list` (items `{section, citation_labels?: string[], citations?: string[]}` — see §10 for display logic); `docx_path: string|null`; `approval_status: string`; `researcher_note: string|null`; `created_at: datetime|null`.

### ReviewProjectOut
`id, project_id: string`; `task_id: string|null`; `title: string`; `pico: object` (`{population, intervention, comparison, outcome}`); `inclusion_criteria, exclusion_criteria: string[]`; `search_log: list` (items `{date, source, query, hits}`); `screening: list` (items `{title, decision, reason, stage}`); `prisma: object` (keys shown: `identification`, `screening`, `eligibility`, `included`); `extractions: list` (items `{outcome, original: {type, value}, standardized: {type, value, se, conversion_formula}}`); `rob: list` (items `{paper_id, overall, domains: {randomization, deviations, missing_data, measurement, reporting}}`); `meta_results: object|null` (`{random_effects: {pooled, ci95}, heterogeneity: {Q, df, I2}, studies: [{paper_id, yi, sei, weight_pct, source_link?}]}`); `approval_status: string`; `created_at: datetime|null`.

### JournalMatchOut
`id: string`; `journal_name: string`; `scope_summary: string|null`; `match_score: float|null` (0–1, displayed as percent with `:.0%`); `requirements: object` (keys used: `article_types`, `word_limit`, `data_policy`); `apc_info: string|null`; `checked_date: string|null`; `source_link: string|null`. Note: `project_id`/`task_id`/`manuscript_id` exist in ORM but are NOT in the Out model.

### ReviewerResponseOut
`id: string`; `reviewer: string|null`; `comment: string`; `response: string` (default `""`); `manuscript_change: string` (default `""`); `status: string` (default `"pending"`; UI options: `pending`, `addressed`, `rebutted`, `wont_fix`).

### WatchTopicOut
`id, project_id, name, query: string`; `sources: list` (default `["semantic_scholar","pubmed"]`); `schedule: string` (default `"daily"` — UI never sets/displays it except via model); `last_run: datetime|null`; `created_at: datetime|null`. (ORM also has `watermark` — not exposed.)

### AlertOut
`id, project_id: string`; `watch_id, paper_id: string|null`; `alert_type: string` (default `"new_paper"`; also `novelty_challenge`); `title: string`; `reason: string|null`; `relevance_score: float|null`; `source_link: string|null`; `acknowledged: bool`; `created_at: datetime|null`.

### ConceptNoteOut
`id, project_id: string`; `task_id: string|null`; `title: string`; `source_domain, target_domain: string|null`; `bridge_concept, shared_mechanism: string|null`; `source_constructs: list`; `target_application: string|null`; `required_adaptations: list`; `source_citations, target_citations: list` (items `{title, source_link, domain}`); `feasibility: object`; `novelty_status: string`; `researcher_note: string|null`; `created_at: datetime|null`.

## 2. Sidebar

Header `⚙️ Connection`.
- Text input **Backend URL**, value = default backend (`BACKEND_URL` env or `http://localhost:8000`), stored in session state; all API calls use it (trailing `/` stripped).
- Health check on every render: `GET /api/health` → `{status: "ok", version: "0.1.0"}`. Success → green `Backend: online`; failure (`api_get` returns null + shows its error) → warning `Backend unreachable — start it with: \`uvicorn app.main:app\``.
- LLM status: `GET /api/llm/status` → `{configured: bool, base_url: string|null, model: string|null, last_error: string|null, last_error_at: string|null, note: string}` (the `note` says template mode is used when disabled; key is never returned).
  - If `configured` → green `🤖 LLM: active ({model or '?'})`; if `last_error` non-empty → warning `⚠️ Last LLM call failed: {first 160 chars of last_error} — agents used templates.`
  - If not configured → caption `🤖 LLM: off — template mode.`
- Expander `🤖 LLM settings`, caption: "Paste your API key once — it's saved to the gitignored .env and takes effect immediately (no restart). The key is never displayed back."
  - Password text input **API key** (placeholder `sk-…`), text input **Base URL (optional)** (placeholder `https://token.sensenova.ai/v1`), text input **Model (optional)** (placeholder `sensenova-6.8-flash-lite`).
  - Button `💾 Save LLM key`: client-side validation — if key empty or < 8 chars → error `Please paste a valid API key.` (no API call). Else `POST /api/llm/configure` JSON `{api_key: <trimmed>, base_url: <trimmed>|null, model: <trimmed>|null}` → `{configured, model, base_url, message: "LLM key saved and active."}`. If response truthy and `configured` → success `LLM active! {message}` + reload. Else error `Could not save the key — check the backend.` Backend also rejects <8 chars with 400 `API key looks too short.`

Page header (main area, above tabs): title `🔬 Autonomous Research Platform`, caption `Phases 1–3 complete · 12 agents + Supervisor · every claim links to its source`.

## 3. Chatbot (floating assistant)

- Fixed bottom-right circular mascot button (64 px, image `ui/assets/assistant_mascot.webp` as base64 data URI; plain text label `💬 Ask the assistant` if the file is missing). Opens a popover panel (min-width 360 px, max-height 70vh, scrollable; on ≤480 px screens `calc(100vw - 48px)`).
- Caption: "Ask about this platform — how to run it, what each agent does, the pipeline steps, troubleshooting. Answers come from the platform's own docs. A screenshot is read with SenseNova vision first; if that fails it falls back to local OCR on your PC automatically — the method is shown under each answer."
- Inputs: file uploader **Screenshot (optional)** (`png`/`jpg`/`jpeg`; preview shown at width 280 with caption `Your screenshot.`); text input **Your question** (placeholder `e.g. How do I run the analysis?`).
- Button **Ask** (only acts when question non-empty after trim):
  - With screenshot: `POST /api/assistant/chat-image`, multipart form: file field `file` = (filename, bytes, MIME type or `image/png`), form field `question` = trimmed question. Backend limits: extensions `.png/.jpg/.jpeg/.webp`, max 10 MB (`Screenshot is too large (max 10 MB).`), empty file → `Empty image file.`, empty question → `Ask a question first.`, wrong extension → `Upload a screenshot image (PNG, JPG or WebP).`
  - Without screenshot: `POST /api/assistant/chat`, JSON `{question: <trimmed>}`. Request model also accepts `screenshot_attached: bool` (default false) and `screenshot_text: string|null` (max 3000 chars) — the UI never sends these.
  - Response (both endpoints, `response_model=dict`): `{answer: string, provenance: "llm"|"template", sources: string[]}` (sources are `"source — heading"` strings from RAG retrieval, top 4). `/chat-image` additionally returns `screenshot_method: "sensenova-vision"|"ocr"|"none"`, `vision_error: string|null`, and `screenshot_text: string` (truncated to 2000 chars, only when text was read).
  - Screenshot reading order (server): SenseNova vision first (only if LLM configured; else `vision_error = "LLM key not configured — vision skipped"`); on ANY vision failure → local Tesseract OCR; if OCR finds nothing → method `none`. `vision_error` is a short one-line reason (≤240 chars), present whenever vision failed even if OCR succeeded.
- History (client-side session state only, never persisted server-side): on success the answer is inserted at the FRONT of `assistant_history` and the list is truncated to the **last 5** entries. Each entry: `{q, a, prov, sources, method, vision_error, shot_text}`. Only the **first 3** are rendered.
- Rendered per history entry (bordered container): `**Q:** {question}`; then method caption:
  - `sensenova-vision` → `📷 Screenshot read via: SenseNova vision`
  - `ocr` → `📷 Screenshot read via: OCR (Tesseract — on this PC)` + if `vision_error` → `Vision failed: {vision_error} — fell back to OCR`
  - `none` → `📷 Screenshot could not be read — paste the visible text` + if `vision_error` → `Vision failed: {vision_error}`
  - if `shot_text` → expander `📝 What the screenshot showed` containing the text in a code block.
  - Then the answer markdown, then caption `via {prov}` + ` · sources: {comma-joined sources}` if sources non-empty.
- On API failure (`api_post` returns null): error `Assistant is unreachable — check the backend is running.` (in addition to the `api_post` error banner).

## 4. Tab 1 — 🏠 Home & Dashboard

- `GET /api/papers/stats` → `{papers: int, papers_by_status: {status: count}, papers_need_upload: int, evidence_items: int, tasks_by_status: {status: count}, tasks_need_approval: int, tasks_need_upload: int}`. Four metric cards: `Papers in bank` = `papers`, `Evidence items` = `evidence_items`, `Awaiting approval` = `tasks_need_approval`, `Papers need PDF upload` = `papers_need_upload`.
- Subheader `Action needed`: `GET /api/supervisor/tasks` (list, default limit 100). Gate map: `needs_approval`→Tasks, `needs_pdf_upload`→Tasks, `needs_gap_approval`→Gaps, `needs_protocol_approval`→Protocols, `needs_analysis_approval`→Analysis, `needs_manuscript_approval`→Writing, `blocked`→Audit. For each task whose status is in the map, a warning: `⚠️ Task \`{task_id[:8]}\` — **{status}** · query: *{query[:80]}* → see *{tab}* tab.` If none: info `Nothing waiting on you right now. 🎉`
- Subheader `Active projects`: `GET /api/memory/projects` → `ProjectOut[]`.
  - Expander `➕ New project` with form `new_project`: text input **Project name**, textarea **Description**, text input **Keywords (comma-separated)**. Submit `Create project` (only acts if name non-empty): `POST /api/memory/projects` JSON `{name, description: <desc>|null, keywords: [split "," trimmed, non-empty]|null}` → on success `Project '{name}' created.` + reload. Duplicate name → 400 `Project '{name}' already exists — open it from the list below instead of creating it again.`
  - Per project, expander `📁 {name}`: description text or `_No description_`. Then `GET /api/memory/projects/{id}/state` → `{project: {id,name,description,status}, summary: {papers, papers_with_pdf, papers_need_upload, active_tasks, tasks_awaiting_input, evidence_items, decisions}, paper_bank: [{id,title,doi,status,source_link,source_api,pub_year}], tasks: [{task_id,query,status,agent_name,duration_seconds}], evidence_graph: [{id,paper_id,claim_text (≤160 chars),page_number,source_url,verification_state}], decisions: [{id,decision_type,user_approved,task_id,evidence_link,details}], activity_feed: [{agent_name,action,task_id,evidence_link,created_at}]}`. UI shows only: `Papers: **{summary.papers}** · Evidence: **{summary.evidence_items}** · Decisions: **{summary.decisions}**` and `**Recent activity**` — first 5 of `activity_feed`, each caption `` `{agent_name}` — {action[:120]} `` + ` · [evidence](evidence_link)` if `evidence_link` present.
  - If no projects: info `No projects yet — create one using '➕ New project' above.`

## 5. Tab 2 — 🔎 Discovery (Agent 1)

- Projects loaded once: `GET /api/memory/projects`; options `{"(none)": null, {project.name: project.id}}`.
- Form `discovery_form`:
  | Field | Type | Default |
  |---|---|---|
  | Research query | text input, placeholder `e.g. human-AI trust in autonomous vehicles` | empty |
  | Semantic Scholar | checkbox | checked |
  | PubMed | checkbox | checked |
  | Max papers per source | slider 1–30 | 10 |
  | Attach to project | selectbox of project names incl. `(none)` | `(none)` |
  | Attempt legal open-access PDF download | checkbox | checked |
  | Submit | `🔎 Search` | |
  On submit with non-empty query: sources = `["semantic_scholar"]` if S2 checked + `["pubmed"]` if PubMed checked (may be empty list). `POST /api/discovery/search` JSON `{query, limit, sources, project_id: <id>|null, download_pdfs: bool}` → `{query, sources, count: int, need_upload: int, papers: PaperOut[]}`. Stored in client session state `last_search`. Success banner: `Found **{count}** unique papers ({need_upload} need PDF upload).` Validation: `query` min length 2, `limit` 1–50 (server).
- Search results (from session `last_search`, persists across rerenders): per paper, bordered container:
  - Heading: title as markdown link to `source_link` (via `source_link_md`).
  - Caption: `{authors joined ", "} — {journal or ''} ({pub_year or 'n/a'})`.
  - Meta line: `{status_badge(status)} · source: \`{source_api}\` · 🟢 OA PDF found` if `oa_url` else `⚪ no OA link`; + ` · DOI: \`{doi}\`` if doi.
  - Link button `🔗 Open source` → `source_link`.
  - If `abstract`: expander `Abstract` with the text.
  - Two columns: if no `pdf_path` → button `⬇ Try OA download` (`POST /api/discovery/papers/{id}/download`, no body → PaperOut; success `Status → {status}` + reload). If `pdf_path` → success chip `PDF ready: \`{basename of pdf_path}\``. Second column: file uploader **Manual PDF upload** (type `pdf`); on file select → `POST /api/discovery/papers/{id}/upload-pdf`, multipart file field `file` = (name, bytes, `application/pdf`) → PaperOut; success `PDF uploaded and linked.` + reload. Upload accepts only real PDFs (magic-byte check; 400 `Uploaded file is not a PDF` / `Only .pdf files are accepted`).
- Subheader `📚 Project papers`:
  - Selectbox **Show papers for project** (same project options; key `bank_proj`).
  - Expander `➕ Add your own papers (e.g. client's publications) — bulk upload`: if no project selected → warning `Select a project first.` Else:
    - Multi-file uploader **PDF files — details auto-fill on upload (edit in the table below)** (type `pdf`). For each NEW file (tracked client-side by `(name, size, form-version)` cache): `POST /api/discovery/papers/extract-metadata`, multipart file field `file` → `{title, authors, journal, year, doi}` (authors as string; 400 `Only .pdf files are accepted`, 422 `Could not read PDF: …`). Results cached in session state.
    - Editable table (columns File [disabled], Title, Authors, Journal, Year, DOI; fixed row count). Caption `Review/edit the extracted details, then add them all.`
    - Button `Add all {n} papers`: per file, skip if title blank or no PDF bytes. `POST /api/discovery/papers/manual`, multipart form fields: `project_id`, `title`, `authors` (string as typed), `journal`, `doi`, `year` (int, only if the Year cell is all digits) + file field `file` = (pdf_name, pdf_bytes, `application/pdf`) → PaperOut. Then form version bumped (fresh form), success `Added {ok}/{total} papers.` + reload; a flag shows `Papers added — form cleared for the next batch.` on the next render. Backend sets status `pdf_acquired` and `source_api: "manual_upload"`.
  - `GET /api/discovery/papers?project_id={id}` (param omitted if no project) → `PaperOut[]`. If empty: info `No papers in this project yet — run a search above or a supervised task from the Tasks tab.`
  - Expander `🗑 Delete papers ({n} in this project)`: warning `This permanently deletes the papers, their PDFs and their evidence items. This cannot be undone.` Checkbox `Yes, I understand — delete them all`; button `Delete all project papers` (disabled unless checkbox checked AND a project selected): `DELETE /api/discovery/papers?project_id={id}` → `{deleted: int, project_id}`; success `Deleted {deleted} papers.` + reload.
  - Per bank paper, bordered container: same title/authors/status header as search results (no abstract, no OA badge, no Open-source button), three columns:
    - OA download button OR `PDF ready: \`{basename}\`` (same as above, keys `bdl_`/`bup_`).
    - Manual PDF upload (same endpoint as above).
    - `🗑` button (help `Delete this paper`, no extra confirm): `DELETE /api/discovery/papers/{id}` → `{deleted: <paper_id>}`; success `Paper deleted.` + reload.
  - PDF serving (used by evidence links): `GET /api/discovery/papers/{paper_id}/pdf` → inline PDF file response (404 `PDF not found` / `PDF file missing`).

## 6. Tab 3 — 🧾 Evidence Explorer (Agent 2)

- `GET /api/papers?limit=200` → `PaperOut[]`. If empty: info `No papers yet — run a discovery search first.` Else selectbox **Paper** with options `"{title[:70]} ({status})"`.
- Source line: `**Source:** [source_link](source_link)`.
- Parse gate by paper status:
  - `pdf_acquired` → button `📖 Parse PDF & index passages`: `POST /api/extraction/papers/{id}/parse` → `{paper_id, pages, passages_indexed, skipped_pages, status}`; success `Indexed {passages_indexed} passages from {pages} pages.` + reload. Errors: 404 `Paper not found`, 409 `Paper has no PDF yet (status={status}). Upload one first.`, 410 `PDF file missing on disk`, 501 on parse runtime error. Sets status `full_text_parsed`.
  - `needs_pdf_upload` → warning `No PDF yet — upload one in the Discovery tab.`
  - `metadata_only` → warning `Only metadata available for this paper.`
  - (Other statuses show no parse UI.)
- If status `full_text_parsed`:
  - Text input **Evidence question** (placeholder `e.g. What sample sizes were used?`), slider **Top findings** 1–10 default 5.
  - Button `⚗️ Extract evidence` (only acts if question non-empty): `POST /api/extraction/papers/{id}/extract` JSON `{query, project_id: <paper.project_id>|null, top_k}` → extract object (NOT EvidenceOut; see below), stored in session `last_extract`. 409 if not parsed: `Parse the PDF first (current status={status}).`
  - Extract response shape: `{paper_id, query, objective: {text, page_number, source_doi_or_url, source_pointer}|null, methodology: {text, page_number, source_doi_or_url, source_pointer}|null, sample_size: string|null, key_findings: [{claim_text, page_number, source_doi_or_url, source_pointer}], direct_quote: {paragraph_quote, page_number, source_doi_or_url, source_pointer}|null, extraction_method: "heuristic_rule_based_v1", verification_state: "machine_extracted"|"unverified", generated_at: ISO, evidence_ids: string[], note?: string}`. Empty case: `key_findings: []`, `objective/methodology/direct_quote: null`, `verification_state: "unverified"`, `note: "No passages indexed for this paper. Parse the PDF first."`
  - Rendered (only if `last_extract` exists AND `key_findings` non-empty), subheader `Structured study extract`:
    - Objective: `**🎯 Objective** (p. {page_number}) — [source](evidence_url)` + text. Methodology likewise `**🔬 Methodology**`. Sample size if present: `**👥 Sample size:** \`{sample_size}\``.
    - `**📌 Key findings**`: per finding, bordered container: claim text, `p. **{page_number}** · [🔗 evidence link](evidence_url)`.
    - Direct quote if present: `**💬 Direct quote** (p. {page_number}) — [source](evidence_url)` + blockquote of `paragraph_quote[:800]`.
    - Caption: `` method: `{extraction_method}` · state: {status_badge(verification_state)} · abstract-only entries are never treated as full-text evidence ``.
- Subheader `Saved evidence`: `GET /api/extraction/evidence?paper_id={id}&limit=50` → `EvidenceOut[]`.
  - Counts caption (only if rows exist): `✅ {n verified} verified · ⏳ {n unverified} unverified · {total} total` where verified = `verification_state == "verified"`, unverified = `== "unverified"`.
  - If any unverified: button `✔ Verify all {n_unver} unverified`: `POST /api/extraction/evidence/bulk-verify?paper_id={id}&state=verified&only_state=unverified` (query params, no body) → `{updated: int, state}`; success `Marked {updated} verified.` then reload (reload is unconditional here — note: it runs even if the call failed, unlike `api_post_rerun`).
  - Per evidence row, bordered container: `claim_text`; meta `p. **{page_number or '?'}** · {status_badge(verification_state)}` + ` · method: *{method[:80]}*` if method; blockquote `paragraph_quote[:500]` if present; link button `📄 Open source PDF` → `evidence_url(e, paper_id)` if resolvable; button `✔ Mark verified`: `POST /api/extraction/evidence/{id}/verify?state=verified` (query param; default `verified`) → EvidenceOut; then reload (unconditional).

## 7. Tab 4 — ✅ Tasks & Approvals (Supervisor & Agent 8)

Caption: `Supervisor pipeline: Discovery → Extraction → mandatory researcher approval → Project Memory.`
- Form `new_task`: text input **New research task** (placeholder `e.g. trust calibration in robotaxis`); selectbox **Attach to project** (project names; only rendered if any projects exist, else `None`). Submit `▶ Run supervised pipeline` (only if query non-empty): payload `{query, limit: 10}` + `project_id` if a project was picked. `POST /api/supervisor/tasks` JSON → TaskOut (runs synchronously; may pause at a gate). Success: `Task finished as **{status}** in {duration_seconds or 0:.1f}s.` + reload. Validation: `query` min length 2, `limit` 1–50.
- `GET /api/supervisor/tasks` (limit 100). If empty: info `No tasks yet.` Per task, expander titled `{status_badge(status)} · {query[:70]} (\`{task_id[:8]}\`)`:
  - Left column: `**Agent:** \`{agent_name}\` · **Duration:** {duration_seconds or '—'}s`. If `error` non-empty → error banner with the raw error text.
  - Right column — actions by status (see §12 phase machine for the full matrix):
    - `needs_approval`: text input **Note**; buttons `✅ Approve` / `❌ Reject` → `POST /api/supervisor/tasks/{id}/approve` JSON `{approved: true|false, note}` via `api_post_rerun`.
    - `needs_pdf_upload`: info `Upload missing PDFs in the Discovery tab, then:` + button `▶ Resume` → `POST /api/supervisor/tasks/{id}/resume` (no body) via `api_post_rerun`.
    - `failed`: button `🔁 Retry` → `POST /api/supervisor/tasks/{id}/retry` via `api_post_rerun`; caption `Tip: if one step failed on bad input, re-attempt that step from its tab (Gaps / Protocols / Analysis / Writing) instead — Retry restarts the whole pipeline from discovery.`
    - `verified`: `GET /api/gaps?task_id={id}`; if no gaps → info `Phase 1 complete. Continue to Phase 2:` + button `💡 Gap discovery (Agent 3)` → `POST /api/supervisor/tasks/{id}/advance-to-gaps` via `api_post_rerun`; else success `Phase 2 pipeline finished for this task.`
    - `needs_gap_approval`: info `Review gaps in the *Gaps & Novelty* tab, then:`; selectbox **Design type** `["mixed_methods","survey","experimental","observational"]`; button `📋 Advance to design (Agent 4)` → `POST /api/supervisor/tasks/{id}/advance-to-design` JSON `{design_type}` via `api_post_rerun`.
    - `needs_protocol_approval`: info `Review protocols in *Protocols*, then:`; button `🛡️ Advance to audit (Agent 7)` → `POST /api/supervisor/tasks/{id}/advance-to-audit` via `api_post_rerun`; caption `Or continue to Phase 3: upload the dataset in the *Analysis* tab and advance from there.`
    - `needs_analysis_approval`: info `Review results in the *Analysis* tab, then:`; button `✍️ Advance to writing (Agent 6)` → `POST /api/supervisor/tasks/{id}/advance-to-writing` JSON `{}` via `api_post_rerun`.
    - `needs_manuscript_approval`: info `Review the draft in the *Writing* tab, then:`; button `🛡️ Final audit (Agent 7)` → `POST /api/supervisor/tasks/{id}/advance-to-final-audit` via `api_post_rerun`.
    - `blocked`: error `⛔ Blocked by high-severity audit flags. See *Audit & Quality* tab.`
    - Other statuses (`queued`, `running`): no action buttons.
  - Nested expander `📜 Execution log (provenance trail)`: code block with `execution_log` or `(empty)`.

## 8. Tab 5 — 💡 Gaps & Novelty (Agent 3) + Cross-domain ideas (Agent 9)

Caption: `Every gap is challenged against prior art before you see a novelty claim. Disproved gaps cannot be approved.`
- `task_link_banner()` (see §13) at top.
- Project selectbox **Project** (key `gap_proj`; if no projects, nothing below renders). `pid` = selected project id.
- Button `🔍 Run gap discovery`: `POST /api/gaps/analyze` JSON `{project_id: pid, max_gaps: 5}` → `GapBriefOut[]`; success `{len} gap brief(s) generated.` + reload. Request model: `project_id` required, `task_id` optional, `max_gaps` 1–15 default 5.
- `GET /api/gaps?project_id={pid}` → `GapBriefOut[]`. If empty: info `No gap briefs yet — run gap discovery above.` Per gap, bordered container:
  - `**{gap_statement}**`; badges line `{status_badge(gap_type)} · {status_badge(verification_status)} · researcher: {status_badge(researcher_decision)}`; caption `Importance **{importance_score}/10** · Feasibility **{feasibility_score}/10**`.
  - Expander `Known vs unknown`: `**Known:** {known_summary or '—'}` / `**Unknown:** {unknown_summary or '—'}`.
  - Expander `Supporting evidence ({len})`: per item `- [title[:80]](source_link) (p. {page_number or '?'})`.
  - Expander `Novelty counter-search ({len})`: caption `` query: `{counter_search_query}` ``; if empty → caption `No prior-art results returned.`; per result `- [title[:80]](source_link) · {relevance_note} \`{source_api}\``.
  - Three columns: text input **Reviewer note**; selectbox **Design** `["mixed_methods","survey","experimental","observational"]`; buttons `✅ Approve` / `❌ Reject` → `POST /api/gaps/{id}/review` JSON `{approved, note}` (+ `design_type` on approve only) → GapBriefOut; then reload (unconditional). Backend rule: approving a gap with `verification_status == "challenged_disproved"` → 400 `Gap was disproved by the novelty challenge — it cannot be approved as novel. Narrow or drop it instead.` Unknown design_type → 400 `Unknown design_type: '…'`.
  - Button `🔁 Re-run counter-search` → `POST /api/gaps/{id}/challenge` (no body) → GapBriefOut; reload. Backend: re-challenge re-runs the counter-search; if the new verdict is `challenged_disproved`, the gap's `researcher_decision` is reset to `pending` and `researcher_note` gets ` [Auto: re-challenge found prior art.]` appended.
- Subheader `🔗 Advance pipeline (task-linked)`, caption `Moves the active task forward. Runs here are linked to the task.` Tasks filtered to status in (`needs_gap_approval`, `failed`) from `GET /api/supervisor/tasks`. If any: selectbox **Task awaiting gap decisions** (options `"{query[:50]}… (\`{task_id[:8]}\`)"`), selectbox **Design type** (same 4 options), button `📋 Advance to design (Agent 4)` → `POST /api/supervisor/tasks/{id}/advance-to-design` JSON `{design_type}` via `api_post_rerun`. Else caption `No tasks waiting on gap decisions.`
- Divider, subheader `🔀 Cross-domain ideas — Agent 9`, caption `Ideas are hypotheses pending Agent 3 novelty search — never findings.` (Only renders if a project is selected.)
  - Two columns: text input **Target domain** (placeholder `e.g. autonomous logistics`), text input **Source domain label (optional)**.
  - Button `💡 Generate cross-domain ideas` (only if target domain non-empty): `POST /api/cross-domain/ideas` JSON `{project_id: pid, target_domain, source_domain: <value>|null, max_ideas: 3}` → `ConceptNoteOut[]`; success `{len} concept note(s) drafted.` + reload. 409 if the project has no evidence: `No evidence in this project yet — run discovery + extraction first.`
  - `GET /api/cross-domain/notes?project_id={pid}` → `ConceptNoteOut[]`. Per note, bordered container: `**{title}**`; `{status_badge(novelty_status)} · {source_domain} → **{target_domain}**`; `bridge_concept` text; caption `Shared mechanism: {shared_mechanism}`; expander `Citations — both domains`: `**Source domain:**` list `- [title[:80]](source_link)`; `**Target domain:**` list or caption `No target-domain citations retrieved.`; expander `Feasibility`: JSON dump of `feasibility`; button `🔍 Run novelty challenge (Agent 3)` → `POST /api/cross-domain/notes/{id}/challenge` (no body) → dict; reload.

## 9. Tab 6 — 📋 Protocols & Measurement (Agent 4)

Caption: `Protocols are drafts until YOU approve them — nothing moves to data collection without your explicit approval.`
- `task_link_banner()` at top. Project selectbox **Project** (key `proto_proj`).
- `GET /api/design/protocols?project_id={pid}` → `ProtocolOut[]`. If empty: info `No protocols yet — approve gaps in Tab 5, then advance to design.` Per protocol, bordered container:
  - `### {title}`; `{status_badge(design_type)} · approval: {status_badge(approval_status)}`.
  - Expander `Research questions & hypotheses`: `- {rq}` per research question; `- *{h}*` per hypothesis.
  - Expander `Protocol sections`: per `sections` key/value — heading `**{key with _ → space, Title Case}**`; if value is a list → `- {item}` each, else plain text.
  - Expander `Measurement model ({len})`: per item `**{construct}** → {scale_name} · 🟢 validated` if `provenance == "validated"` else `🟠 PROPOSED — NOT validated`; `citation` as caption if present; link button `🔗 Original scale source` → `source_link` if present; if not validated → warning `{usage_note or "Newly written items — pilot and validate before use."}`; if validated and `usage_note` → caption with it.
  - Expander `Ethics checklist ({len})`: per item, if `"HUMAN APPROVAL"` appears in `item` → error `⛔ **{item}** — {detail}`; else `⬜ **{item}** — {detail}`.
  - If `approval_checkpoint.required` → warning `🛑 {approval_checkpoint.message}`.
  - Two columns: text input **Reviewer note**; buttons `✅ Approve` / `❌ Reject` → `POST /api/design/protocols/{id}/review` JSON `{approved, note}` → ProtocolOut; reload (unconditional).
  - If `approval_status` in (`pending`, `rejected`, `approved`): expander `🔄 Regenerate protocol`, caption `Rebuild this protocol without restarting the pipeline. The old version is kept as 'superseded' — never deleted.` Fields: text input **Constructs (comma-separated, optional)** (placeholder `Leave blank to re-extract from evidence, e.g. trust, perceived risk, acceptance`); selectbox **Design type** (same 4 options, initial index = current `design_type`); button `🔄 Regenerate` → `POST /api/design/protocols/{id}/regenerate` JSON `{constructs: [trimmed non-empty]|null, design_type, note: <reviewer note>}` → new ProtocolOut (old row marked `superseded`); reload. Note: `target_population`/`sample_size_needed` exist in the request model but the UI never sends them.
- Subheader `🔗 Advance pipeline (task-linked)` + same caption as Tab 5. Tasks filtered to (`needs_protocol_approval`, `failed`). If any: selectbox **Task awaiting protocol decisions**, button `🛡️ Advance to audit (Agent 7)` → `POST /api/supervisor/tasks/{id}/advance-to-audit` via `api_post_rerun`. Else caption `No tasks waiting on protocol decisions.`
- NOTE: `POST /api/design/protocols` (create, body `{gap_id, design_type="mixed_methods", target_population?, sample_size_needed?, constructs?}`), `POST /api/design/measurement-model` (JSON `{constructs: [≥1]}` → list of scale mappings) and `POST /api/design/sampling-ethics-plan` (query params `target_population`, `sample_size_needed?`, `design_type="survey"`) exist in the API but are **never called by the UI**.

## 10. Tab 7 — 🛡️ Audit & Quality Check (Agent 7)

Caption: `Independent verification: HIGH-severity flags block progression. Nothing is auto-fixed.`
- `task_link_banner()` at top. Project selectbox **Project** (key `audit_proj`).
- Button `🔍 Run full audit`: `POST /api/audit/reports` JSON `{project_id: pid}` → AuditReportOut; success `Audit complete: **{overall_status}**` + reload. (Request model also accepts `task_id`, `protocol_id`, `manuscript_text`, `cited_paper_ids` — UI sends none.)
- `GET /api/audit/reports?project_id={pid}` → `AuditReportOut[]`. If empty: info `No audit reports yet.` Per report, bordered container:
  - `**Report \`{id[:8]}\`** · {status_badge(overall_status)}`; four metrics from `summary`: `🔴 High` = `flags_high`, `🟠 Medium` = `flags_medium`, `Papers audited` = `papers_audited`, `Unverified evidence` = `evidence_unverified`.
  - If `overall_status == "blocked"` → error `⛔ BLOCKED — resolve high-severity flags before the pipeline can proceed.`
  - Per flag, bordered container: `{status_badge(severity)} · \`{category}\` · {status}`; `claim_text` text; if `expected` → caption `Expected: {expected}`; if `found` → caption `Found: {found}`; if `passage_text` → blockquote `passage_text[:400]`; `p. **{page_number or '?'}**` + ` · [🔗 source](source_link)` if present; if `status == "open"` → button `✔ Mark resolved` → `POST /api/audit/flags/{flag_id}/resolve` (no body) → `{flag_id, status}`; reload.
- Subheader `Numerical consistency check`: `GET /api/papers?project_id={pid}&limit=200`; if papers exist, form `numcheck`: selectbox **Paper** (options `title[:60]`), text input **Label** (placeholder `e.g. Study 1 sample`), **Metric** (`e.g. sample size n`), **Reported value** (`e.g. 250`), **Location** (`e.g. Table 2`). Submit `Check against extraction` (only acts if value non-empty):
  - First `GET /api/extraction/evidence?paper_id={selected}&limit=50`; build `source_evidence` = per evidence row `{paper_id, sample_size, paragraph_quote, page_number, source_url}`.
  - Then `POST /api/audit/numerics` JSON `{reported_table: [{label, metric, value, paper_id, location}], source_evidence}` → `{checked: int, matched: int, flags: [{severity, category, claim_text, ...}]}`.
  - Display: `Checked **{checked}**, matched **{matched}**.` + per flag a warning `{status_badge(severity)} \`{category}\` — {claim_text}`.
  - NOTE: `POST /api/audit/claims` (JSON `{manuscript_or_text: ≥10 chars, cited_paper_ids: [≥1]}`) exists but is **never called by the UI**.

## 11. Tab 8 — 📊 Analysis (Agent 5)

Caption: `Every number is computed from your uploaded data. The exact reproduction script is saved with each run.`
- `task_link_banner()` at top. Project selectbox **Project** (key `an_proj`).
- **Analysis-config form** (shared helper, used twice with different key prefixes `an` / `advan`): selectbox **Analysis type** `["descriptive","full_suite","ttest","anova","chi2","correlation","regression"]` (order as listed). Per-type config fields — each is a **dropdown of CSV columns when a file has been uploaded** (columns read client-side from the CSV header only), otherwise a free **text input**:
  | Type | Config fields (→ `config` JSON keys) |
  |---|---|
  | `descriptive` | none (`config = {}`) |
  | `full_suite` | Outcome column (optional — auto-detect): dropdown `["(auto-detect)"] + columns` or text input; if chosen value ≠ `"(auto-detect)"` → `config.outcome`. Caption: `Descriptives + correlations + regression in one run. Outcome auto-detected (override below if needed).` |
  | `ttest` | Group column (2 groups) → `group_col`; Value column (numeric) → `value_col` |
  | `anova` | Group column (2+ groups) → `group_col`; Value column (numeric) → `value_col` |
  | `chi2` | Column 1 → `col1`; Column 2 → `col2` |
  | `correlation` | Columns (multiselect if columns known, else comma-separated text) → `cols: string[]` |
  | `regression` | Outcome column → `outcome`; Predictors (multiselect if columns known, else comma-separated text) → `predictors: string[]` |
  - **Client-side-only rule (no API equivalent):** the `"(auto-detect)"` option. A plain dropdown would pre-select the first column (e.g. `respondent_id`) and silently submit an ID column as the outcome; `"(auto-detect)"` sends NO `outcome` key so the backend picks it by name hints. CSV column lists are built client-side by reading only the header row of the uploaded file (`pandas.read_csv(nrows=0)`); if parsing fails → empty list → text inputs.
- Subheader `🔬 New analysis run (standalone exploration)`:
  - File uploader **Dataset (CSV)** (type `csv`, key `an_file`). Config form (`an` prefix) with that file's columns.
  - Button `▶ Run analysis` (only if a file is selected): `POST /api/analysis/runs`, multipart: file field `file` = (name, bytes, `text/csv`); form fields `project_id`, `analysis_type`, `config` = JSON-stringified config object → AnalysisRunOut. Success: `Run complete: {cleaning_report.n_rows_clean} clean rows.` + reload. 400 `Only .csv datasets are accepted`, `config is not valid JSON: …`.
- Subheader `Analysis runs`: `GET /api/analysis/runs?project_id={pid}` → `AnalysisRunOut[]`. Per run, bordered container:
  - `**{dataset_name}** · \`{analysis_type}\` · {status_badge(approval_status)}`; caption `` checksum `{dataset_checksum[:16]}…` · run `{id[:8]}` ``.
  - Expander `Cleaning report`: JSON dump of `cleaning_report`. Expander `Results`: JSON dump of `results`.
  - Three columns: **⬇ Repro script** download button — direct `GET /api/analysis/runs/{id}/script` (plain-text response, NOT via `api_get`; fetched with a raw HTTP GET, downloaded as `run_{id[:8]}.py`; silently skipped if the request fails); **✅ Approve** → `POST /api/analysis/runs/{id}/review` JSON `{approved: true}` (note omitted → `""`) then reload; **❌ Reject** → same with `{approved: false}` then reload.
- Subheader `🔗 Advance pipeline (task-linked)` + caption `Moves the active task forward. Runs here are linked to the task.` Tasks filtered to (`needs_protocol_approval`, `verified`, `failed`). If any: selectbox **Task**, file uploader **Dataset (CSV) for pipeline** (key `adv_an_file`), config form (`advan` prefix) with that file's columns. Button `📊 Advance to analysis (Agent 5)` (only if a file is selected): `POST /api/supervisor/tasks/{task_id}/advance-to-analysis`, multipart: file field `file` = (name, bytes, `text/csv`); form fields `analysis_type`, `config` = JSON-stringified config → TaskOut; on non-null response → reload (reload is NOT via `api_post_rerun` here — the code checks `_res is not None` then reruns, so errors stay visible). Else (no matching tasks) nothing is shown for this section (no caption — unlike Tabs 5/6/9).
  - NOTE: `POST /api/analysis/coding-dataset` (form `project_id`) and `GET /api/analysis/coding-dataset/{project_id}` (CSV download) exist but are **never called by the UI**.

## 12. Tab 9 — ✍️ Writing (Agent 6)

Caption: `Drafts use ONLY your evidence, approved analyses and protocols. Nothing is invented; every claim keeps its source link.`
- `task_link_banner()` at top. Project selectbox **Project** (key `wr_proj`).
- Expander `🎨 Style profile (from your own texts)`:
  - File uploader **Upload your papers (PDF or TXT — multiple allowed)** (types `pdf`, `txt`); textarea **Or paste 1+ of your own texts (blank line between texts)** (height 150).
  - Button **Build style profile**: texts are assembled **client-side** — PDF files are read locally with PyMuPDF (`fitz`, all pages joined with `\n`); TXT files decoded UTF-8 (errors ignored); pasted corpus split on blank lines (`\n\n`). Files that fail to read → warning `Could not read {name}: {error}` (continues with the rest). If no texts → warning `Upload at least one file or paste some text first.` and stop (no API call).
  - `POST /api/writing/style-profile` JSON `{texts: string[]}` (≥1 required; 400 `At least one non-empty text is required.`) → style-profile dict (style metrics object, e.g. sentence/word/passive/hedge/connector/first-person counts — exact keys defined by `agent6.build_style_profile`; UI just JSON-dumps it). Stored in session `style_profile` and shown as raw JSON.
  - If a project is selected, the profile is also saved: `POST /api/memory/projects/{project_id}/decisions` JSON `{decision_type: "style_profile", details: <profile dict>, user_approved: true}` → success `Style profile saved to this project — it will be used for every manuscript drafted here.`
  - On load, if no session profile and a project is selected: `GET /api/memory/projects/{project_id}/decisions/latest?decision_type=style_profile` → `{decision: DecisionOut|null}`; if present, `style_profile = decision.details`, stored in session, info `Using the style profile saved for this project.`
  - **Round 5k update (landed 2026-12-06, commit f02a49f — the React panel uses this):** the profile now auto-updates when papers are added and when manuscripts are approved, with version history. `GET /api/writing/style-profile/{project_id}` → `{project_id, profile, version, trigger, updated_at, n_papers, n_approved_manuscripts, n_texts, history: [{version, trigger, created_at, avg_sentence_length_words, passive_constructions_per_1000w, hedging_per_1000w, first_person_per_1000w, favored_connectors, n_papers, n_approved_manuscripts, n_texts}]}` (history newest-first; `profile` is null until the agent has learned a tone). Manual rebuild: `POST /api/writing/style-profile/{project_id}/rebuild` → same shape (400 `Not enough text in this project to build a style profile yet — add papers or approve a manuscript first.`; 404 `Unknown project_id`).
- If a project is selected:
  - Subheader `🔬 Draft manuscript (standalone exploration)`: `GET /api/design/protocols?project_id={pid}`; selectbox **Approved protocol (optional)** with options `{"(none)": null, {protocol.title[:60]: protocol.id}}` (label says "Approved" but the list is NOT filtered by approval status — client-side quirk, reproduce as-is or filter; the UI lists all protocols). Text input **Manuscript title**; multiselect **Sections** options `["abstract","introduction","methods","results","discussion","conclusion"]`, default = all six.
  - Button `✍️ Draft manuscript` (only if ≥1 section selected): `POST /api/writing/manuscripts` JSON `{project_id: pid, protocol_id: <id>|null, title: <title>|null, sections: [...], style_profile: <session profile>|null}` → ManuscriptOut; success `Drafted {len(sections)} sections.` + reload. Request defaults: `sections` defaults to the six sections, `style_profile` optional.
  - Subheader `Manuscripts`: `GET /api/writing/manuscripts?project_id={pid}` → `ManuscriptOut[]`. Per manuscript, bordered container:
    - `**{title}** · {status_badge(approval_status)}`.
    - Per section: expander `{SectionName.capitalize()}` with the section markdown text.
    - Expander `Evidence map`: per item, if `citation_labels` non-empty → `**{section}**: {labels joined "; "}`; else `**{section}**: {", ".join("[source](url)")}` or `—` if no citations.
    - Three columns: **📄 Export .docx** → `POST /api/writing/manuscripts/{id}/docx` (no body) → `{manuscript_id, docx_path}`; on success `Exported — download:` + link button `⬇ Download .docx` → `GET /api/writing/manuscripts/{id}/docx` (file download, `manuscript_{id[:8]}.docx`; 404 `No .docx yet — export it first.` if not exported). **✅ Approve** → `POST /api/writing/manuscripts/{id}/review?approved=true` (**query params, no JSON body**; `note` defaults `""`) then reload. **❌ Reject** → same with `?approved=false` then reload.
  - Subheader `🔗 Advance pipeline (task-linked)` + caption. Tasks filtered to (`needs_analysis_approval`, `needs_manuscript_approval`, `failed`). If any: selectbox **Task** (options `"{query[:50]}… \`{task_id[:8]}\` [{status}]"`, values are the full task objects):
    - status `needs_analysis_approval` → button `✍️ Advance to writing (Agent 6)` → `POST /api/supervisor/tasks/{id}/advance-to-writing` JSON `{}` via `api_post_rerun`.
    - status `needs_manuscript_approval` → button `🛡️ Final audit (Agent 7)` → `POST /api/supervisor/tasks/{id}/advance-to-final-audit` via `api_post_rerun`.
    - status `failed` → caption `Task failed — re-attempt the step that failed.` + BOTH buttons (same endpoints as above, distinct keys). Note: the writing button will report its missing prerequisite instead of running if no analysis is approved (see §14).
    - Else (no matching tasks): nothing shown for this section (no caption).

## 13. Tab 10 — 📚 Review (Agent 10, Systematic Review)

Caption: `PRISMA 2020-aligned: logged searches, staged screening, documented effect conversions, RoB, meta-analysis.`
- Project selectbox **Project** (key `rv_proj`). No `task_link_banner()` on this tab.
- Expander `➕ New review project` with form `new_review`: text input **Review title**; two columns — **PICO: Population**, **PICO: Intervention** / **PICO: Comparison**, **PICO: Outcome**; textarea **Inclusion criteria (one per line)**; textarea **Exclusion criteria (one per line)**. Submit `Create` (only if title non-empty): `POST /api/reviews` JSON `{project_id, title, pico: {population, intervention, comparison, outcome}, inclusion_criteria: [lines trimmed, non-empty], exclusion_criteria: [...]}` → ReviewProjectOut; success `Review created.` + reload. Validation: `title` min length 3.
- `GET /api/reviews?project_id={pid}` → `ReviewProjectOut[]`. Selectbox **Review** (options `title[:60]`). If selected: `GET /api/reviews/{id}` → full ReviewProjectOut (re-fetched; list items are already full dicts).
  - Expander `🔎 Search log ({len(search_log)})`: form `add_search` — text input **Source**, **Exact query**, number input **Hits** (min 0, step 1, default 0). Submit `Log search` (only if source and query non-empty): `POST /api/reviews/{id}/searches?source={}&query={}&hits={int}` (**query params, no body**) → ReviewProjectOut; reload. Listed: `` `{date}` · **{source}** · `{query}` → {hits} hits `` per entry (all entries, no truncation).
  - Expander `🧪 Screening ({len(screening)})`: form `add_screen` — text input **Record title**; three columns: selectbox **Stage** `["title_abstract","full_text"]`, selectbox **Decision** `["include","exclude","maybe"]`, text input **Reason (required if excluded)**. Submit `Record` (only if title non-empty): `POST /api/reviews/{id}/screening?title={}&decision={}&reason={}&stage={}` (**query params**) → ReviewProjectOut; reload. Listed: **last 10** screening entries only: `{status_badge(decision)} · {stage} · {title[:70]}` + ` — _{reason}_` if reason present.
  - Expander `📊 PRISMA flow`: button `Compute PRISMA` → `POST /api/reviews/{id}/prisma` (no body) → `{identification, screening, eligibility, included, ...}` (full dict returned; UI re-fetches review on reload). Displayed (if `prisma` non-empty): JSON of only keys `identification`, `screening`, `eligibility`, `included`.
  - Expander `📈 Effects ({len(extractions)})`: form `add_effect` — selectbox **Type** `["d","r","or","logor"]`, number input **Value** (format `%.4f`), number input **SE (optional)** (format `%.4f`), text input **Outcome label**. Submit `Extract`: `POST /api/reviews/{id}/effects?paper_id=manual&effect_type={}&value={float}&se={float|null}&outcome={}` (**query params**; `paper_id` is hard-coded `"manual"`; `se` omitted when 0/empty) → ReviewProjectOut; reload. Listed per extraction: `{outcome}: {original.type}={original.value} → {standardized.type}={standardized.value:.3f} (SE {standardized.se}) · {standardized.conversion_formula}`.
  - Expander `⚖️ Risk of Bias ({len(rob)})`: form `add_rob` — text input **Paper label**; five columns, one selectbox per domain `["randomization","deviations","missing_data","measurement","reporting"]`, each options `["low","some_concerns","high"]`. Submit `Assess` (only if paper label non-empty): `POST /api/reviews/{id}/rob` JSON `{paper_id: <label>, domains: {domain: rating}}` → ReviewProjectOut; reload. Listed: `{paper_id}: overall **{overall}** · {domain}={rating}, …`.
  - Expander `🧮 Meta-analysis`: button `Run meta-analysis` → `POST /api/reviews/{id}/meta` (no body) → `{fixed_effects, random_effects: {pooled, ci95}, heterogeneity: {Q, df, I2}, studies: [{paper_id, yi, sei, weight_pct, source_link?}]}`; reload (review re-fetch shows stored `meta_results`). If `meta_results` present: metric `Pooled (random)` = `random_effects.pooled`; caption `95% CI {random_effects.ci95} · I² = {heterogeneity.I2}`; per study caption `{paper_id}: g={yi} (SE {sei}) · {weight_pct}%` + ` ([source](source_link))` if present.
  - NOTE: `POST /api/reviews/{id}/review` (JSON `{approved, note}`) exists but is **never called by the UI** — review approval has no UI.

## 14. Tab 11 — 📰 Journal (Agent 11)

Caption: `Scope matching is date-stamped — always verify on the official journal page before submitting. This system never submits.`
- Project selectbox **Project** (key `jn_proj`). No `task_link_banner()`.
- Text input **Manuscript keywords (comma-separated)**. Button `🎯 Match journals` (only if keywords non-empty after trim): `POST /api/journals/match` JSON `{project_id: pid, keywords: [trimmed non-empty], top_n: 5}` → `JournalMatchOut[]`; then reload (results shown from the list endpoint below, not from this response).
- `GET /api/journals/matches?project_id={pid}` → `JournalMatchOut[]`. Per match, bordered container: `**{journal_name}** — match {match_score:.0%}` (percent, 0 decimals; crashes if `match_score` is null — backend always sets it); caption `scope_summary`; caption `Types: {requirements.article_types} · Limit: {requirements.word_limit} · Data: {requirements.data_policy}`; caption `APC: {apc_info} (checked {checked_date})`; if `source_link` → link button `🔗 Official journal page`.
- Subheader `Reviewer response matrix`:
  - Client-side queue in session state `rev_comments` (list, initial `[]`; never persisted server-side until built). Form `add_comment`: text input **Reviewer (e.g. Reviewer 1)**, textarea **Comment**. Submit `Add comment` (only if comment non-empty after trim): appends `{reviewer: <value>|null, comment: <trimmed>}` to the queue + reload.
  - If queue non-empty: text `{n} comment(s) queued.` + button `Build response matrix`: `POST /api/journals/responses` JSON `{project_id: pid, comments: [{reviewer, comment}, ...]}` (`manuscript_id` omitted → null) → `ReviewerResponseOut[]`; on success queue cleared + reload.
  - `GET /api/journals/responses?project_id={pid}` → `ReviewerResponseOut[]`. Per row, bordered container: `**{reviewer or 'Reviewer'}** · {status_badge(status)}`; blockquote of `comment`; textarea **Your response** (initial value = `response`); textarea **Manuscript change** (initial value = `manuscript_change`); selectbox **Status** `["pending","addressed","rebutted","wont_fix"]` (initial index = current status, default 0 if unknown); button `💾 Save` → `POST /api/journals/responses/{id}` JSON `{response, manuscript_change, status}` then reload.
  - ⚠️ **UI/API MISMATCH (reproduce or fix deliberately):** the backend defines this update as **`PATCH /api/journals/responses/{id}`** (`ReviewerResponseUpdate` body, same three fields). The Streamlit UI calls it with `api_post` (POST) and has no PATCH helper, so the Save button hits a non-existent POST route (405). React builders must use PATCH.

## 15. Tab 12 — 📡 Intel (Agent 12)

Caption: `Watches discover; alerts never modify approved plans automatically.`
- Project selectbox **Project** (key `in_proj`). No `task_link_banner()`. (The task brief lists 11 tabs; the UI actually has 12 — this is the 12th.)
- Expander `➕ New watch` with form `new_watch`: text input **Watch name**, text input **Query**, two columns of checkboxes **Semantic Scholar** (default checked) / **PubMed** (default checked). Submit `Create` (only if name and query non-empty): sources = checked ones, fallback `["semantic_scholar"]` if none checked. `POST /api/intelligence/watches` JSON `{project_id: pid, name, query, sources}` → WatchTopicOut; reload. (`schedule` defaults to `"daily"` server-side; UI never sets it.)
- `GET /api/intelligence/watches?project_id={pid}` → `WatchTopicOut[]`. Per watch, bordered container, two columns (4:1): left `**{name}** · \`{query}\`` + caption `last run: {last_run or 'never'} · sources: {sources joined ", "}`; right button `▶ Run` → `POST /api/intelligence/watches/{id}/run` (no body; query param `limit` defaults to 10 server-side) → `{watch_id, new_papers: int, alerts: [...]}`; success `{new_papers} new papers, {len(alerts)} alerts.` + reload.
- Subheader `Alerts`: checkbox **Show acknowledged** (default unchecked). `GET /api/intelligence/alerts?project_id={pid}&acknowledged={show_ack}` — note: when unchecked the UI sends `acknowledged=false` (only unacknowledged); when checked it sends `acknowledged=true` (only acknowledged — NOT "all"). If empty: info `No alerts.` Per alert, bordered container: icon `🚨` if `alert_type == "novelty_challenge"` else `📰`; `**{title}** · {status_badge(alert_type)}`; caption `relevance {relevance_score}`; `reason` text; if `source_link` → link button `🔗 Source`; if not acknowledged → button `✔ Acknowledge` → `POST /api/intelligence/alerts/{id}/acknowledge` (no body) → `{alert_id, acknowledged: true}`; reload.

## 16. Pipeline phase machine (Supervisor)

Task statuses in order (happy path): `queued` → `running` → `needs_pdf_upload` (gate 1, no PDF) → `running` (resume) → `needs_approval` (gate 2) → `verified` → `needs_gap_approval` → `needs_protocol_approval` → (audit pass → stays `needs_protocol_approval` per code? see below) → `needs_analysis_approval` → `needs_manuscript_approval` → `verified` (final audit pass) or `blocked` (HIGH audit flags) or `failed` (error / researcher rejection).

Exact transitions (from `app/agents/supervisor.py`):
| Step | Call | From status | To status |
|---|---|---|---|
| Create + run | `POST /supervisor/tasks` | (new) | `running` → `needs_pdf_upload` (no paper has a PDF) / `needs_approval` (evidence extracted, incl. 0 items) / `failed` (exception; `error` = message, ≤2000 chars) |
| Resume | `POST /supervisor/tasks/{id}/resume` | `needs_pdf_upload` | `running` → `needs_approval` / `failed`. If no uploaded PDFs found, task stays `needs_pdf_upload` (log only, no error). |
| Approve | `POST /supervisor/tasks/{id}/approve` `{approved, note}` | `needs_approval` | `verified` (approved; saves Agent 8 decision `task_evidence_approved`); `failed` with `error = "Rejected by researcher: {note or 'no reason given'}"` (rejected) |
| Retry | `POST /supervisor/tasks/{id}/retry` | `failed` | `queued` → re-runs whole pipeline from discovery |
| Advance to gaps | `POST /supervisor/tasks/{id}/advance-to-gaps` | `verified` | `needs_gap_approval` (reuses unlinked standalone gaps if any exist instead of re-running discovery) / `failed` (gap-discovery exception) |
| Advance to design | `POST /supervisor/tasks/{id}/advance-to-design` `{design_type}` | `needs_gap_approval`, `failed` | `needs_protocol_approval` / `failed` (design exception) |
| Advance to audit | `POST /supervisor/tasks/{id}/advance-to-audit` | `needs_protocol_approval`, `failed` | `blocked` (any report `overall_status == "blocked"`, i.e. HIGH flags) or stays `needs_protocol_approval` on pass (the code sets no new status on pass — the task remains awaiting protocol decisions; the researcher proceeds via the Analysis tab's task-linked advance) / `failed` (audit exception) |
| Advance to analysis | `POST /supervisor/tasks/{id}/advance-to-analysis` (multipart CSV) | `needs_protocol_approval`, `verified`, `failed` | `needs_analysis_approval` / `failed` (analysis exception) |
| Advance to writing | `POST /supervisor/tasks/{id}/advance-to-writing` `{sections?}` | `needs_analysis_approval`, `failed` | `needs_manuscript_approval` / `failed` (writing exception) |
| Advance to final audit | `POST /supervisor/tasks/{id}/advance-to-final-audit` | `needs_manuscript_approval`, `failed` | `verified` (pass; saves decision `manuscript_audited`) / `blocked` (any approved manuscript's report is `blocked`) / `failed` (exception) |

Notes: `failed` is deliberately allowed as a re-entry status for design/audit/analysis/writing/final-audit (Round 5i pattern) — a failed step does not consume its approved inputs, and re-attempting reuses existing approved gaps/protocols/runs/manuscripts instead of duplicating them. Advance-to-design also claims standalone (unlinked) approved project gaps for the task. Advance-to-gaps claims unlinked standalone gaps. Advance-to-analysis uses the FIRST approved protocol; advance-to-writing uses the first approved protocol if any (may be null) and the project's saved `style_profile` decision.

### Exact backend error strings (400s, returned as `detail`; UI shows them via the `api_post` banner)

| Condition | Exact `detail` |
|---|---|
| Run task from wrong status | `Task {id} cannot run from status='{status}'` |
| Resume when not waiting | `Task {id} is not waiting for uploads (status='{status}')` |
| Approve when not awaiting | `Task {id} is not awaiting approval (status='{status}')` |
| Retry when not failed | `Only failed tasks can be retried (status='{status}')` |
| Advance-to-gaps from wrong status | `Task {id} must be 'verified' (evidence approved) before gap discovery (status='{status}').` |
| Advance-to-design from wrong status | `Task {id} is not awaiting gap decisions (status='{status}').` |
| Advance-to-design, unknown design type | `Unknown design_type: '{design_type}'` |
| Advance-to-design, no approved gaps | `No approved gaps for this task/project ({n_total} gap brief(s) in project '{name}', {n_appr} approved). Approve at least one gap brief first.` |
| Advance-to-audit from wrong status | `Task {id} is not awaiting protocol decisions (status='{status}').` |
| Advance-to-audit, no approved protocols | `No protocols approved yet — approve at least one protocol first.` |
| Advance-to-analysis from wrong status | `Task {id} is not ready for analysis (status='{status}').` |
| Advance-to-analysis, no approved protocols | `No protocols approved yet — approve at least one protocol first.` |
| Advance-to-analysis / standalone run, non-CSV | `Only .csv datasets are accepted` |
| Advance-to-analysis / standalone run, bad config JSON | `config is not valid JSON: {error}` |
| Advance-to-writing from wrong status | `Task {id} is not awaiting analysis decisions (status='{status}').` |
| Advance-to-writing, no approved runs | `No analysis runs approved yet — approve at least one run first.` |
| Advance-to-final-audit from wrong status | `Task {id} is not awaiting manuscript decisions (status='{status}').` |
| Advance-to-final-audit, no approved manuscripts | `No manuscripts approved yet — approve at least one draft first.` |
| Unknown task id (any advance) | `Unknown task_id: {id}` (raised as ValueError → 400, not 404) |
| Task not found (GET single) | 404 `Task not found` |
| Gap approve when disproved | `Gap was disproved by the novelty challenge — it cannot be approved as novel. Narrow or drop it instead.` |
| Parse when no PDF | 409 `Paper has no PDF yet (status={status}). Upload one first.` |
| Extract when not parsed | 409 `Parse the PDF first (current status={paper.status}).` |
| Cross-domain ideas, no evidence | 409 `No evidence in this project yet — run discovery + extraction first.` |
| Duplicate project name | 400 `Project '{name}' already exists — open it from the list below instead of creating it again.` |
| LLM key too short | 400 `API key looks too short.` |
| Assistant empty question | 400 `Ask a question first.` |
| Assistant bad image | 400 `Upload a screenshot image (PNG, JPG or WebP).` / `Screenshot is too large (max 10 MB).` / `Empty image file.` |
| PDF download of missing file | 404 `PDF not found` / `PDF file missing` |
| DOCX download before export | 404 `No .docx yet — export it first.` |
| Coding dataset not built | 404 `No coding dataset built yet — POST /analysis/coding-dataset first` |
| Analysis script missing | 404 `Script file not found` |
| Evidence verify, unknown id | 404 `Evidence not found` |

Also: `POST /supervisor/tasks` with `sources: null` uses defaults; `limit` 1–50; `query` min 2 chars (422 validation errors from FastAPI are shown by the same `api_post` banner using the raw body text, since `detail` is then a list, not a string — reproduce by showing the raw error payload).

## 17. Task-linked ("Advance pipeline") vs standalone exploration

- `task_link_banner()` (Tabs 5, 6, 7, 8, 9 only — NOT Tabs 10, 11, 12): `GET /api/supervisor/tasks`; takes the FIRST task whose status is NOT in (`verified`, `failed`, `blocked`); if one exists shows info banner: `🔗 **Active task:** {query[:70]} (\`{task_id[:8]}\` · {status}) — use **🔗 Advance pipeline** below to keep runs linked to the task. 🔬 Standalone runs above are for exploration only and won't move the task forward.` Returns that task (unused by callers). If none, no banner.
- Standalone runs (Gaps `Run gap discovery`, Protocols list/review, Analysis `New analysis run`, Writing `Draft manuscript`) create records with `task_id = null` (or the standalone caller passes none) — they do NOT change any task status. The supervisor's advance steps later CLAIM unlinked standalone gaps/protocols for the task (see §16 notes).
- Task-linked sections (subheader `🔗 Advance pipeline (task-linked)`, caption `Moves the active task forward. Runs here are linked to the task.`) appear at the bottom of Tabs 5, 6, 8, 9 (and the Tasks tab itself, Tab 4, is the task-linked control surface). Each filters `GET /api/supervisor/tasks` to the statuses valid for that step (see per-tab sections) and offers exactly the advance button(s) valid there. When no task matches: Tabs 5/6 show caption `No tasks waiting on gap/protocol decisions.`; Tabs 8/9 show nothing for that section.

## 18. Client-side-only behaviour (NOT in the API)

- `"(auto-detect)"` outcome option in full-suite analysis (§11) — sends no `outcome` key.
- CSV column dropdowns built client-side from the uploaded file's header row (§11); text-input fallback when no file/columns.
- Style-profile text assembly: local PyMuPDF PDF text extraction + UTF-8 TXT decode + blank-line splitting of pasted text (§12). The API only receives `texts: string[]`.
- Bulk-paper metadata pre-fill cache keyed by `(filename, size, form-version)`; versioned form keys (`mpb_files_{n}`, `mpb_editor_{n}`) to force a fresh form after each add (§5).
- Assistant history: last 5 kept in session, first 3 rendered (§3). Reviewer-comment queue `rev_comments` in session until `Build response matrix` (§14).
- `last_search` / `last_extract` session caches (§5/§6) — results persist across rerenders without re-fetching.
- Destructive confirms: bulk paper delete uses a checkbox `Yes, I understand — delete them all` + disabled button (no modal); single-paper delete has NO confirm. No other destructive action has a confirm dialog.
- Home "Action needed" gate→tab map (§4) is UI-only.
- The `"(none)"` project option maps to `project_id: null`.
- Manuscript protocol selectbox label says "Approved protocol (optional)" but lists ALL protocols unfiltered (§12).
- Analysis repro-script download uses a raw GET (not the `api_get` helper) and is silently skipped on failure (§11).
- Journal match-score formatting `{score:.0%}` assumes non-null `match_score` (§14).

## 19. Endpoints the UI never calls (do not need UI, but exist in the API)

`PATCH /api/papers/{id}/status` (`{status}`); `POST /api/memory/projects/{id}/activity`; `GET /api/memory/projects/{id}/feed`; `POST /api/design/protocols`; `POST /api/design/measurement-model`; `POST /api/design/sampling-ethics-plan`; `POST /api/audit/claims`; `POST /api/analysis/coding-dataset`; `GET /api/analysis/coding-dataset/{project_id}`; `POST /api/reviews/{id}/review`; `GET /api/supervisor/tasks/{id}`; `GET /api/gaps/{id}`; `GET /api/design/protocols/{id}`; `GET /api/audit/reports/{id}`; `GET /api/analysis/runs/{id}`; `GET /api/writing/manuscripts/{id}`; `GET /api/cross-domain/notes/{id}`; `GET /api/reviews/{id}` is used (Tab 10 re-fetch).

## 20. Error-display rule (global)

Every `api_get`/`api_post`/`api_delete` failure renders an error banner inline (`Backend {METHOD} {path} failed…`, see §0). Supervisor actions use `api_post_rerun` so a failed advance/approve/resume/retry does NOT reload the page — the error stays visible and the task status is unchanged. A few places (Evidence bulk-verify, per-item verify, gap/protocol review, manuscript/analysis approve-reject, journal save) call `st.rerun()` unconditionally after `api_post`, so on failure the banner may be wiped by the reload — React builders should use the `api_post_rerun` pattern everywhere instead.
