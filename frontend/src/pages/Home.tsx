/**
 * Home & Dashboard (contract §4): metric cards, action-needed list,
 * projects with workspace state + recent activity.
 */
import { useEffect, useState } from 'react'
import { apiGet, apiPost } from '../lib/api'
import { useApp } from '../lib/store'
import type { Activity, DashboardStats, Project, TabId } from '../lib/types'
import { Alert, Button, Card, CardBody, CardHeader, EmptyState, Field, Input, PageHeader, Textarea } from '../components/ui'
import Wizard from '../components/Wizard'

const GATE_TAB: Record<string, { tab: TabId; label: string }> = {
  needs_approval: { tab: 'tasks', label: 'Tasks' },
  needs_pdf_upload: { tab: 'tasks', label: 'Tasks' },
  needs_gap_approval: { tab: 'gaps', label: 'Gaps' },
  needs_protocol_approval: { tab: 'protocols', label: 'Protocols' },
  needs_analysis_approval: { tab: 'analysis', label: 'Analysis' },
  needs_manuscript_approval: { tab: 'writing', label: 'Writing' },
  blocked: { tab: 'audit', label: 'Audit' },
}

interface WorkspaceState {
  summary: {
    papers: number
    papers_with_pdf: number
    papers_need_upload: number
    active_tasks: number
    tasks_awaiting_input: number
    evidence_items: number
    decisions: number
  }
  activity_feed: Activity[]
}

function NewProjectForm({ onCreated }: { onCreated: () => void }) {
  const { pushToast, pushApiError } = useApp()
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [keywords, setKeywords] = useState('')
  const [saving, setSaving] = useState(false)

  async function create() {
    if (!name.trim()) return
    setSaving(true)
    try {
      const kws = keywords.split(',').map((k) => k.trim()).filter(Boolean)
      await apiPost<Project>('/memory/projects', {
        name: name.trim(),
        description: description.trim() || null,
        keywords: kws.length > 0 ? kws : null,
      })
      pushToast(`Project '${name.trim()}' created.`)
      setName('')
      setDescription('')
      setKeywords('')
      setOpen(false)
      onCreated()
    } catch (err) {
      pushApiError(err, 'Could not create project')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="mb-4">
      <Button variant="secondary" size="sm" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
        ➕ New project
      </Button>
      {open && (
        <Card className="mt-3">
          <CardBody className="space-y-3">
            <Field label="Project name" required>
              <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Client Mobility Research" />
            </Field>
            <Field label="Description">
              <Textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={2} />
            </Field>
            <Field label="Keywords (comma-separated)">
              <Input value={keywords} onChange={(e) => setKeywords(e.target.value)} placeholder="trust, autonomous vehicles" />
            </Field>
            <Button variant="primary" onClick={create} loading={saving} disabled={!name.trim()}>
              Create project
            </Button>
          </CardBody>
        </Card>
      )}
    </div>
  )
}

function ProjectCard({ project }: { project: Project }) {
  const [open, setOpen] = useState(false)
  const [state, setState] = useState<WorkspaceState | null>(null)
  const [loading, setLoading] = useState(false)
  const { pushApiError } = useApp()

  async function toggle() {
    const next = !open
    setOpen(next)
    if (next && !state) {
      setLoading(true)
      try {
        const s = await apiGet<WorkspaceState>(`/memory/projects/${project.id}/state`)
        setState(s)
      } catch (err) {
        pushApiError(err, 'Could not load project state')
      } finally {
        setLoading(false)
      }
    }
  }

  return (
    <Card>
      <button type="button" onClick={toggle} className="flex w-full items-center gap-2 px-5 py-3 text-left" aria-expanded={open}>
        <span className="font-medium text-zinc-900 dark:text-zinc-50">📁 {project.name}</span>
        <span aria-hidden className="ml-auto text-zinc-400">{open ? '▾' : '▸'}</span>
      </button>
      {open && (
        <CardBody className="border-t border-zinc-200 dark:border-zinc-800">
          {project.description ? (
            <p className="text-sm text-zinc-600 dark:text-zinc-300">{project.description}</p>
          ) : (
            <p className="text-sm italic text-zinc-400">No description</p>
          )}
          {loading && <p className="mt-2 text-sm text-zinc-500">Loading…</p>}
          {state && (
            <div className="mt-3 space-y-3">
              <p className="text-sm">
                Papers: <strong>{state.summary.papers}</strong> · Evidence:{' '}
                <strong>{state.summary.evidence_items}</strong> · Decisions:{' '}
                <strong>{state.summary.decisions}</strong>
              </p>
              <div>
                <h4 className="text-sm font-semibold text-zinc-800 dark:text-zinc-200">Recent activity</h4>
                {state.activity_feed.slice(0, 5).length === 0 ? (
                  <p className="text-sm text-zinc-500">No activity yet.</p>
                ) : (
                  <ul className="mt-1 space-y-1">
                    {state.activity_feed.slice(0, 5).map((a) => (
                      <li key={a.id} className="text-sm text-zinc-600 dark:text-zinc-300">
                        <code className="rounded bg-zinc-100 px-1 text-xs dark:bg-zinc-800">{a.agent_name}</code>{' '}
                        — {a.action.slice(0, 120)}
                        {a.evidence_link && (
                          <>
                            {' · '}
                            <a href={a.evidence_link} target="_blank" rel="noreferrer" className="text-teal-600 underline dark:text-teal-400">
                              evidence
                            </a>
                          </>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}
        </CardBody>
      )}
    </Card>
  )
}

export default function HomePage() {
  const { tasks, navigate, projects, refreshProjects, activeTask } = useApp()
  const [stats, setStats] = useState<DashboardStats | null>(null)
  const [statsError, setStatsError] = useState(false)

  useEffect(() => {
    let cancelled = false
    apiGet<DashboardStats>('/papers/stats')
      .then((s) => {
        if (!cancelled) setStats(s)
      })
      .catch(() => {
        if (!cancelled) setStatsError(true)
      })
    return () => {
      cancelled = true
    }
  }, [])

  const actionNeeded = tasks.filter((t) => GATE_TAB[t.status])

  return (
    <div className="space-y-6">
      <PageHeader
        title="Home & Dashboard"
        sub="Phases 1–3 complete · 12 agents + Supervisor · every claim links to its source"
      />

      <Wizard task={activeTask} />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          { label: 'Papers in bank', value: stats?.papers },
          { label: 'Evidence items', value: stats?.evidence_items },
          { label: 'Awaiting approval', value: stats?.tasks_need_approval },
          { label: 'Papers need PDF upload', value: stats?.papers_need_upload },
        ].map((m) => (
          <Card key={m.label}>
            <CardBody>
              <div className="text-2xl font-bold text-zinc-900 dark:text-zinc-50">
                {statsError ? '—' : (m.value ?? '…')}
              </div>
              <div className="text-sm text-zinc-500 dark:text-zinc-400">{m.label}</div>
            </CardBody>
          </Card>
        ))}
      </div>

      <Card>
        <CardHeader title="Action needed" />
        <CardBody>
          {actionNeeded.length === 0 ? (
            <Alert tone="success">Nothing waiting on you right now. 🎉</Alert>
          ) : (
            <ul className="space-y-2">
              {actionNeeded.map((t) => {
                const gate = GATE_TAB[t.status]
                return (
                  <li key={t.task_id}>
                    <Alert tone="warning">
                      ⚠️ Task <code>{t.task_id.slice(0, 8)}</code> — <strong>{t.status}</strong> ·{' '}
                      <em>{t.query.slice(0, 80)}</em> → see{' '}
                      <button
                        type="button"
                        className="font-medium underline"
                        onClick={() => navigate(gate.tab)}
                      >
                        {gate.label}
                      </button>{' '}
                      tab.
                    </Alert>
                  </li>
                )
              })}
            </ul>
          )}
        </CardBody>
      </Card>

      <div>
        <h2 className="mb-3 text-lg font-semibold text-zinc-900 dark:text-zinc-50">Active projects</h2>
        <NewProjectForm onCreated={() => void refreshProjects()} />
        {projects.length === 0 ? (
          <EmptyState title="No projects yet" body="Create one using '➕ New project' above." />
        ) : (
          <div className="space-y-3">
            {projects.map((p) => (
              <ProjectCard key={p.id} project={p} />
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
