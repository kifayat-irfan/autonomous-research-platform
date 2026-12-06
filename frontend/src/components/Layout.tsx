/**
 * App shell: sidebar navigation (12 tabs), Connection panel (backend URL,
 * health, LLM status + key settings), theme toggle, and the global
 * persistent error stack + success toasts.
 */
import { useState, type ReactNode } from 'react'
import {
  BarChart3,
  BookOpen,
  CheckSquare,
  ClipboardList,
  FileText,
  FlaskConical,
  Home,
  Lightbulb,
  Moon,
  Newspaper,
  Radio,
  Search,
  ShieldCheck,
  PenLine,
  Sun,
} from 'lucide-react'
import { apiPost } from '../lib/api'
import { useApp } from '../lib/store'
import type { TabId } from '../lib/types'
import { Alert, Button, Input, Select } from './ui'
import NextStepGuide from './NextStepGuide'

const NAV: { id: TabId; label: string; icon: typeof Home }[] = [
  { id: 'home', label: 'Home', icon: Home },
  { id: 'discovery', label: 'Discovery', icon: Search },
  { id: 'evidence', label: 'Evidence', icon: FileText },
  { id: 'tasks', label: 'Tasks', icon: CheckSquare },
  { id: 'gaps', label: 'Gaps', icon: Lightbulb },
  { id: 'protocols', label: 'Protocols', icon: ClipboardList },
  { id: 'audit', label: 'Audit', icon: ShieldCheck },
  { id: 'analysis', label: 'Analysis', icon: BarChart3 },
  { id: 'writing', label: 'Writing', icon: PenLine },
  { id: 'review', label: 'Review', icon: BookOpen },
  { id: 'journal', label: 'Journal', icon: Newspaper },
  { id: 'intel', label: 'Intel', icon: Radio },
]

function LlmSettings() {
  const { pushToast, pushApiError, refreshConnection } = useApp()
  const [open, setOpen] = useState(false)
  const [key, setKey] = useState('')
  const [baseUrl, setBaseUrl] = useState('')
  const [model, setModel] = useState('')
  const [saving, setSaving] = useState(false)
  const [localError, setLocalError] = useState<string | null>(null)

  async function save() {
    if (!key || key.trim().length < 8) {
      setLocalError('Please paste a valid API key.')
      return
    }
    setLocalError(null)
    setSaving(true)
    try {
      const r = await apiPost<{ configured: boolean; message?: string }>('/llm/configure', {
        api_key: key.trim(),
        base_url: baseUrl.trim() || null,
        model: model.trim() || null,
      })
      if (r.configured) {
        pushToast(`LLM active! ${r.message ?? ''}`)
        setKey('')
        await refreshConnection()
      } else {
        setLocalError('Could not save the key — check the backend.')
      }
    } catch (err) {
      pushApiError(err, 'Could not save the key')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="rounded-lg border border-zinc-200 dark:border-zinc-800">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between px-3 py-2 text-sm font-medium text-zinc-700 dark:text-zinc-300"
        aria-expanded={open}
      >
        🤖 LLM settings
        <span aria-hidden>{open ? '▾' : '▸'}</span>
      </button>
      {open && (
        <div className="space-y-2 border-t border-zinc-200 px-3 py-3 dark:border-zinc-800">
          <p className="text-xs text-zinc-500 dark:text-zinc-400">
            Paste your API key once — it&apos;s saved to the gitignored .env and takes effect
            immediately (no restart). The key is never displayed back.
          </p>
          <Input
            type="password"
            placeholder="sk-…"
            value={key}
            onChange={(e) => setKey(e.target.value)}
            aria-label="API key"
          />
          <Input
            placeholder="Base URL (optional)"
            value={baseUrl}
            onChange={(e) => setBaseUrl(e.target.value)}
            aria-label="Base URL (optional)"
          />
          <Input
            placeholder="Model (optional)"
            value={model}
            onChange={(e) => setModel(e.target.value)}
            aria-label="Model (optional)"
          />
          {localError && (
            <Alert tone="error" onClose={() => setLocalError(null)}>
              {localError}
            </Alert>
          )}
          <Button variant="primary" size="sm" onClick={save} loading={saving} className="w-full">
            💾 Save LLM key
          </Button>
        </div>
      )}
    </div>
  )
}

function SidebarContent() {
  const {
    activeTab,
    navigate,
    projects,
    projectId,
    setProjectId,
    backendUrl,
    setBackendUrl,
    backendOnline,
    llmConfigured,
    llmModel,
    llmLastError,
    refreshConnection,
    dark,
    toggleTheme,
  } = useApp()
  const [urlDraft, setUrlDraft] = useState(backendUrl)

  return (
    <div className="flex h-full flex-col gap-4 p-4">
      <div className="flex items-center gap-2 px-1">
        <FlaskConical className="h-6 w-6 text-teal-600" aria-hidden />
        <div>
          <div className="text-base font-bold leading-tight text-zinc-900 dark:text-zinc-50">
            Research Platform
          </div>
          <div className="text-[11px] text-zinc-500 dark:text-zinc-400">
            12 agents + Supervisor
          </div>
        </div>
        <button
          type="button"
          onClick={toggleTheme}
          aria-label={dark ? 'Switch to light mode' : 'Switch to dark mode'}
          className="ml-auto rounded-lg border border-zinc-200 p-1.5 text-zinc-500 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-400 dark:hover:bg-zinc-800"
        >
          {dark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
        </button>
      </div>

      <nav aria-label="Sections" className="flex flex-col gap-0.5">
        {NAV.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => navigate(id)}
            aria-current={activeTab === id ? 'page' : undefined}
            className={`flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
              activeTab === id
                ? 'bg-teal-600/10 text-teal-700 dark:bg-teal-500/10 dark:text-teal-300'
                : 'text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800'
            }`}
          >
            <Icon className="h-4 w-4" aria-hidden />
            {label}
          </button>
        ))}
      </nav>

      <div className="mt-2 space-y-2">
        <label className="block text-xs font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
          Project
        </label>
        <Select
          value={projectId ?? ''}
          onChange={(e) => setProjectId(e.target.value || null)}
          aria-label="Project"
        >
          {projects.length === 0 && <option value="">No projects yet</option>}
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </Select>
      </div>

      <div className="mt-auto space-y-3 border-t border-zinc-200 pt-4 dark:border-zinc-800">
        <div>
          <div className="mb-1 text-xs font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
            ⚙️ Connection
          </div>
          <div className="flex gap-2">
            <Input
              value={urlDraft}
              onChange={(e) => setUrlDraft(e.target.value)}
              onBlur={() => {
                if (urlDraft.trim() && urlDraft !== backendUrl) {
                  setBackendUrl(urlDraft.trim())
                  void refreshConnection()
                }
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
              }}
              aria-label="Backend URL"
              className="text-xs"
            />
          </div>
          <div
            className={`mt-2 rounded-lg px-3 py-2 text-sm font-medium ${
              backendOnline === true
                ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300'
                : backendOnline === false
                  ? 'bg-rose-100 text-rose-800 dark:bg-rose-900/40 dark:text-rose-300'
                  : 'bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400'
            }`}
          >
            {backendOnline === true
              ? 'Backend: online'
              : backendOnline === false
                ? 'Backend unreachable — start it with: uvicorn app.main:app'
                : 'Backend: checking…'}
          </div>
          <div
            className={`mt-2 rounded-lg px-3 py-2 text-sm ${
              llmConfigured
                ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300'
                : 'bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400'
            }`}
          >
            {llmConfigured ? `🤖 LLM: active (${llmModel ?? '?'})` : '🤖 LLM: off — template mode.'}
          </div>
          {llmConfigured && llmLastError && (
            <Alert tone="warning" title="Last LLM call failed">
              {llmLastError.slice(0, 160)} — agents used templates.
            </Alert>
          )}
        </div>
        <LlmSettings />
      </div>
    </div>
  )
}

export default function Layout({ children }: { children: ReactNode }) {
  const { activeTab, navigate, errors, dismissError, toasts } = useApp()

  return (
    <div className="flex min-h-screen">
      {/* Desktop sidebar */}
      <aside className="sticky top-0 hidden h-screen w-64 shrink-0 border-r border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900 lg:block">
        <SidebarContent />
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Mobile top bar */}
        <header className="sticky top-0 z-30 border-b border-zinc-200 bg-white/90 backdrop-blur dark:border-zinc-800 dark:bg-zinc-900/90 lg:hidden">
          <div className="flex items-center gap-2 px-4 py-3">
            <FlaskConical className="h-5 w-5 shrink-0 text-teal-600" aria-hidden />
            <span className="font-bold text-zinc-900 dark:text-zinc-50">Research Platform</span>
            <Select
              value={activeTab}
              onChange={(e) => navigate(e.target.value as TabId)}
              aria-label="Section"
              className="ml-auto w-40"
            >
              {NAV.map(({ id, label }) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </Select>
          </div>
        </header>

        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6">
          {/* Global persistent errors — never auto-cleared (Round 5h). */}
          {errors.length > 0 && (
            <div className="mb-4 space-y-2" aria-live="polite">
              {errors.map((e) => (
                <Alert key={e.id} tone="error" onClose={() => dismissError(e.id)}>
                  {e.message}
                </Alert>
              ))}
            </div>
          )}
          {/* Guided next step — top of every page, visible without scrolling. */}
          <div className="mb-4">
            <NextStepGuide />
          </div>
          {children}
        </main>
      </div>

      {/* Success toasts (auto-dismiss) */}
      <div className="pointer-events-none fixed bottom-24 right-4 z-50 flex flex-col gap-2" aria-live="polite">
        {toasts.map((t) => (
          <div
            key={t.id}
            className="pointer-events-auto rounded-lg border border-emerald-300 bg-emerald-50 px-4 py-2 text-sm text-emerald-900 shadow-lg dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-200"
          >
            {t.message}
          </div>
        ))}
      </div>
    </div>
  )
}
