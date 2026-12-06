# Research Platform — React frontend

A modern React + Vite + TypeScript + Tailwind CSS (v4) frontend for the
Autonomous Research Platform. It talks to the **existing FastAPI backend only**
— no backend changes were needed (CORS already allows all origins, all
routers are mounted under `/api`).

The Streamlit dashboard (`ui/app.py`, port 8501) still works untouched and
remains the fallback. This React UI (port 5173) is the demo UI.

## What it covers

All 12 tabs of the Streamlit app, plus a guided 9-step wizard that follows
the task's pipeline phase (Discovery → Evidence → Gaps → Protocol → Audit →
Analysis → Writing → Final audit → Journal):

- **Home** — dashboard, project list, action-needed items
- **Discovery** (Agent 1) — search / extract / add papers to the bank
- **Evidence** (Agent 2) — extracted evidence, bulk verify, per-paper verify
- **Tasks** — task cards, phases, execution log, Retry, advance buttons
- **Gaps** (Agent 3) — approve/reject gaps, advance to design
- **Protocols** (Agent 4) — regenerate, approve/reject + reviewer note
- **Audit** (Agent 7) — task-linked + standalone audit reports
- **Analysis** (Agent 5) — standalone + task-linked runs, CSV upload,
  outcome auto-detect, Cleaning report / Results / Repro script,
  Approve/Reject
- **Writing** (Agent 6) — draft manuscripts, Export .docx, Approve/Reject,
  **Style Profile panel** (Round 5k: learned tone numbers, version,
  trigger, last-updated, what it learned from, version history, Rebuild)
- **Review** (Agent 10) — systematic-review workspace: searches, screening,
  PRISMA, effects, risk of bias, meta-analysis
- **Journal** (Agent 11) — keyword matching, ranked journals with official
  page links, reviewer response matrix
- **Intel** (Agent 12) — research-intelligence briefings
- **Sidebar** — Connection panel (backend URL, online status), LLM status +
  settings (key entry), dark/light theme
- **Assistant** — floating mascot chatbot with screenshot upload; shows
  whether the screenshot was read by `sensenova-vision` or `ocr`

Backend errors stay visible everywhere (they are never auto-cleared on
rerender or navigation). Destructive actions ask for confirmation first.

## Run it (Windows PC — PowerShell)

The backend must already be running on port 8000, exactly as for Streamlit.
Open **two** terminals **in the repo folder itself**
(`E:\autonomous-research-platform` — the folder that contains `app/`,
`frontend/`, `ui/` and `.venv`).

```powershell
# Terminal 1 — backend (http://localhost:8000, docs at /docs)
.\.venv\Scripts\Activate.ps1
uvicorn app.main:app --reload

# Terminal 2 — React UI (http://localhost:5173)
cd frontend
npm install     # first time only (also after pulling new changes)
npm run dev
```

Then open **http://localhost:5173** in the browser.

If the backend runs somewhere else, change the URL in the sidebar
**Connection** panel — it is saved in the browser and used for every call.
The default is `http://localhost:8000`.

Linux/macOS — same steps, shell syntax (from the repo folder):

```bash
source .venv/bin/activate
uvicorn app.main:app --reload

# second terminal
cd frontend
npm install
npm run dev
```

Requirements: **Node.js 20+** (`node --version`), npm comes with it.
No other install is needed — the backend, database and demo data are shared
with the Streamlit app, so projects, tasks and papers show up in both UIs.

## Switch back to Streamlit

```powershell
$env:BACKEND_URL="http://localhost:8000"; streamlit run ui/app.py
```

Open **http://localhost:8501**. Both UIs can run at the same time — they read
and write the same backend and the same database.

## Verify / test

```bash
cd frontend
npm run build    # production build AND the real typecheck (tsc -b)
npm test         # Vitest component tests (mocked fetch), 35 tests
```

Note: plain `npx tsc --noEmit` checks **nothing** here — the root
`tsconfig.json` only holds project references. `npm run build` is the
typecheck that counts.

Backend suite (from the repo root):

```powershell
.\.venv\Scripts\python.exe -m pytest tests/ -q
```

## Structure

```
frontend/
├── CONTRACT.md               # UI/API contract — source of truth for every
│                             #   screen, endpoint, payload and error string
├── README.md                 # this file
├── vite.config.ts            # Tailwind v4 plugin + Vitest (jsdom) config
├── src/
│   ├── main.tsx / App.tsx    # entry, tab map
│   ├── index.css             # Tailwind v4, dark mode via class (dark default)
│   ├── lib/
│   │   ├── api.ts            # fetch client; base URL from localStorage,
│   │   │                     #   default http://localhost:8000, paths under /api
│   │   ├── types.ts          # TS mirrors of the backend *Out models
│   │   ├── phases.ts         # 9 pipeline steps, status colours, helpers
│   │   └── store.tsx         # AppProvider: projects/tasks, persistent
│   │                         #   error stack (never auto-cleared), toasts, theme
│   ├── components/
│   │   ├── Layout.tsx        # sidebar (12 tabs), Connection panel, LLM settings
│   │   ├── Wizard.tsx        # 9-step guided pipeline view
│   │   ├── Chatbot.tsx       # floating mascot assistant + screenshot upload
│   │   ├── StyleProfilePanel.tsx  # Round 5k style profile + version history
│   │   └── ui.tsx            # shadcn-style Button/Card/Badge/Input/…
│   └── pages/
│       ├── Home.tsx  Discovery.tsx  Evidence.tsx  Tasks.tsx  Gaps.tsx
│       ├── Protocols.tsx  Audit.tsx  Analysis.tsx  Writing.tsx
│       └── Review.tsx  Journal.tsx  Intel.tsx
│       └── *.test.tsx        # component tests (mocked fetch)
└── public/
    └── assistant_mascot.webp # chatbot mascot (copy of ui/assets/…)
```

## Notes / known limits

- The wizard's "pipeline complete" state is derived from the latest
  **verified** task (the store's active task excludes verified tasks) and
  the gaps it produced.
- Journal "Save" uses **PATCH** (the Streamlit app called POST on a
  PATCH-only route and got a 405).
- Full-suite analysis outcome defaults to **"(auto-detect)"** and sends no
  `outcome` key.
- The Style Profile panel reads `GET /writing/style-profile/{project_id}`
  (Round 5k). If the backend predates Round 5k, the panel shows the load
  error instead of a profile.
- No live-browser click-through was run by the build agent — verify the demo
  flow in the browser before presenting it.
