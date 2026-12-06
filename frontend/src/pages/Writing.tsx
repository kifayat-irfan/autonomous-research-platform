/**
 * Writing — Agent 6 (contract §12).
 * Drafts use ONLY your evidence, approved analyses and protocols.
 * Nothing is invented; every claim keeps its source link.
 */
import { useCallback, useEffect, useState } from 'react'
import { apiDownload, apiGet, apiPost } from '../lib/api'
import { useApp } from '../lib/store'
import type { Manuscript, Protocol, Task } from '../lib/types'
import { fmtDate, shortId, statusClasses } from '../lib/phases'
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  EmptyState,
  Field,
  Input,
  PageHeader,
  Select,
} from '../components/ui'
import StyleProfilePanel, { type StyleProfile } from '../components/StyleProfilePanel'
import { TaskBanner } from './Analysis'

const ALL_SECTIONS = ['abstract', 'introduction', 'methods', 'results', 'discussion', 'conclusion']

function titleCase(s: string): string {
  return s.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
}

/** Render one evidence-map item (contract §12 display logic). */
function evidenceMapLine(item: unknown): string | null {
  if (item === null || typeof item !== 'object') return null
  const it = item as Record<string, unknown>
  const section = typeof it.section === 'string' ? it.section : 'Section'
  const labels = Array.isArray(it.citation_labels)
    ? it.citation_labels.filter((l): l is string => typeof l === 'string')
    : []
  if (labels.length > 0) return `${section}: ${labels.join('; ')}`
  const citations = Array.isArray(it.citations)
    ? it.citations.filter((c): c is string => typeof c === 'string')
    : []
  if (citations.length > 0) return `${section}: ${citations.join(', ')}`
  return `${section}: —`
}

function ManuscriptCard({ ms, onReviewed }: { ms: Manuscript; onReviewed: () => void }) {
  const { pushToast, pushApiError } = useApp()
  const [busy, setBusy] = useState<'approve' | 'reject' | 'docx' | null>(null)
  const [docxReady, setDocxReady] = useState(false)
  const [openSections, setOpenSections] = useState<Record<string, boolean>>({})
  const [showEvidence, setShowEvidence] = useState(false)

  async function review(approved: boolean) {
    setBusy(approved ? 'approve' : 'reject')
    try {
      // Query params, no JSON body (contract §12).
      await apiPost<Manuscript>(
        `/writing/manuscripts/${ms.id}/review`,
        undefined,
        { approved, note: '' },
      )
      pushToast(approved ? 'Manuscript approved.' : 'Manuscript rejected.')
      onReviewed()
    } catch (err) {
      pushApiError(err, 'Could not review manuscript')
    } finally {
      setBusy(null)
    }
  }

  async function exportDocx() {
    setBusy('docx')
    try {
      await apiPost<{ manuscript_id: string; docx_path: string }>(
        `/writing/manuscripts/${ms.id}/docx`,
      )
      setDocxReady(true)
      pushToast('Exported — download the .docx below.')
    } catch (err) {
      pushApiError(err, 'Could not export .docx')
    } finally {
      setBusy(null)
    }
  }

  async function downloadDocx() {
    try {
      await apiDownload(`/writing/manuscripts/${ms.id}/docx`, `manuscript_${shortId(ms.id)}.docx`)
    } catch (err) {
      pushApiError(err, 'Could not download .docx')
    }
  }

  const sections = Object.entries(ms.sections ?? {})
  const evidenceMap = Array.isArray(ms.evidence_map) ? ms.evidence_map : []

  return (
    <Card>
      <CardBody className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <strong className="text-zinc-900 dark:text-zinc-50">{ms.title}</strong>
          <Badge className={statusClasses(ms.approval_status)}>{ms.approval_status}</Badge>
          <span className="ml-auto text-xs text-zinc-500 dark:text-zinc-400">
            {fmtDate(ms.created_at)}
          </span>
        </div>

        {sections.map(([name, text]) => (
          <div key={name}>
            <button
              type="button"
              onClick={() => setOpenSections((p) => ({ ...p, [name]: !p[name] }))}
              aria-expanded={Boolean(openSections[name])}
              className="text-sm font-medium text-teal-600 underline dark:text-teal-400"
            >
              {openSections[name] ? '▾' : '▸'} {titleCase(name)}
            </button>
            {openSections[name] && (
              <p className="mt-1 whitespace-pre-wrap text-sm text-zinc-700 dark:text-zinc-300">
                {typeof text === 'string' ? text : JSON.stringify(text)}
              </p>
            )}
          </div>
        ))}

        <div>
          <button
            type="button"
            onClick={() => setShowEvidence((v) => !v)}
            aria-expanded={showEvidence}
            className="text-sm font-medium text-teal-600 underline dark:text-teal-400"
          >
            {showEvidence ? '▾' : '▸'} Evidence map
          </button>
          {showEvidence && (
            <ul className="mt-1 space-y-1 text-sm text-zinc-700 dark:text-zinc-300">
              {evidenceMap.length === 0 ? (
                <li className="text-zinc-400">No evidence map entries.</li>
              ) : (
                evidenceMap.map((item, i) => (
                  <li key={i}>{evidenceMapLine(item) ?? '—'}</li>
                ))
              )}
            </ul>
          )}
        </div>

        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" size="sm" onClick={exportDocx} loading={busy === 'docx'}>
            📄 Export .docx
          </Button>
          {(docxReady || ms.docx_path) && (
            <Button variant="secondary" size="sm" onClick={downloadDocx}>
              ⬇ Download .docx
            </Button>
          )}
          <Button variant="success" size="sm" onClick={() => void review(true)} loading={busy === 'approve'}>
            ✅ Approve
          </Button>
          <Button variant="danger" size="sm" onClick={() => void review(false)} loading={busy === 'reject'}>
            ❌ Reject
          </Button>
        </div>
      </CardBody>
    </Card>
  )
}

const ADVANCE_STATUSES = ['needs_analysis_approval', 'needs_manuscript_approval', 'failed']

export default function WritingPage() {
  const { projectId, projects, setProjectId, activeTask, tasks, pushToast, pushApiError, refreshTasks } =
    useApp()
  const [styleProfile, setStyleProfile] = useState<StyleProfile | null>(null)
  const [protocols, setProtocols] = useState<Protocol[]>([])
  const [protocolId, setProtocolId] = useState('')
  const [title, setTitle] = useState('')
  const [sections, setSections] = useState<string[]>([...ALL_SECTIONS])
  const [manuscripts, setManuscripts] = useState<Manuscript[]>([])
  const [loading, setLoading] = useState(false)
  const [drafting, setDrafting] = useState(false)
  const [advTaskId, setAdvTaskId] = useState('')
  const [advancing, setAdvancing] = useState<string | null>(null)

  const loadData = useCallback(async () => {
    if (!projectId) {
      setProtocols([])
      setManuscripts([])
      return
    }
    setLoading(true)
    try {
      const [ps, mss] = await Promise.all([
        apiGet<Protocol[]>('/design/protocols', { project_id: projectId }),
        apiGet<Manuscript[]>('/writing/manuscripts', { project_id: projectId }),
      ])
      setProtocols(ps)
      setManuscripts(mss)
    } catch (err) {
      pushApiError(err, 'Could not load manuscripts')
    } finally {
      setLoading(false)
    }
  }, [projectId, pushApiError])

  useEffect(() => {
    void loadData()
  }, [loadData])

  function toggleSection(s: string) {
    setSections((prev) =>
      prev.includes(s) ? prev.filter((x) => x !== s) : [...prev, s],
    )
  }

  async function draftManuscript() {
    if (!projectId || sections.length === 0) return
    setDrafting(true)
    try {
      await apiPost<Manuscript>('/writing/manuscripts', {
        project_id: projectId,
        protocol_id: protocolId || null,
        title: title.trim() || null,
        sections,
        style_profile: styleProfile,
      })
      pushToast(`Drafted ${sections.length} sections.`)
      setTitle('')
      await loadData()
    } catch (err) {
      pushApiError(err, 'Could not draft manuscript')
    } finally {
      setDrafting(false)
    }
  }

  async function advance(task: Task, step: 'writing' | 'final-audit') {
    setAdvancing(step)
    try {
      const path =
        step === 'writing'
          ? `/supervisor/tasks/${task.task_id}/advance-to-writing`
          : `/supervisor/tasks/${task.task_id}/advance-to-final-audit`
      await apiPost<Task>(path, step === 'writing' ? {} : undefined)
      pushToast(
        step === 'writing' ? 'Task advanced to writing.' : 'Task advanced to final audit.',
      )
      await refreshTasks()
      await loadData()
    } catch (err) {
      pushApiError(err, 'Could not advance task')
    } finally {
      setAdvancing(null)
    }
  }

  const advanceTasks = tasks.filter((t) => ADVANCE_STATUSES.includes(t.status))
  const advTask = advanceTasks.find((t) => t.task_id === advTaskId) ?? null

  return (
    <div className="space-y-6">
      <PageHeader
        title="Writing — Agent 6"
        sub="Drafts use ONLY your evidence, approved analyses and protocols. Nothing is invented; every claim keeps its source link."
      />

      <TaskBanner task={activeTask} />

      <Field label="Project">
        <Select value={projectId ?? ''} onChange={(e) => setProjectId(e.target.value || null)}>
          <option value="">— Select a project —</option>
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </Select>
      </Field>

      <StyleProfilePanel projectId={projectId} onProfileChange={setStyleProfile} />

      {!projectId ? (
        <EmptyState title="Select a project" body="Pick a project above to draft or review manuscripts." />
      ) : (
        <>
          <Card>
            <CardHeader title="🔬 Draft manuscript (standalone exploration)" />
            <CardBody className="space-y-4">
              <Field label="Approved protocol (optional)">
                <Select value={protocolId} onChange={(e) => setProtocolId(e.target.value)}>
                  <option value="">(none)</option>
                  {protocols.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.title.slice(0, 60)}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Manuscript title">
                <Input
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g. Trust calibration in robotaxis"
                />
              </Field>
              <Field label="Sections">
                <div className="flex flex-wrap gap-3">
                  {ALL_SECTIONS.map((s) => (
                    <label key={s} className="flex items-center gap-1.5 text-sm text-zinc-700 dark:text-zinc-300">
                      <input
                        type="checkbox"
                        checked={sections.includes(s)}
                        onChange={() => toggleSection(s)}
                      />
                      {titleCase(s)}
                    </label>
                  ))}
                </div>
              </Field>
              <Button
                variant="primary"
                onClick={draftManuscript}
                loading={drafting}
                disabled={sections.length === 0}
              >
                ✍️ Draft manuscript
              </Button>
            </CardBody>
          </Card>

          <div>
            <h2 className="mb-3 text-lg font-semibold text-zinc-900 dark:text-zinc-50">Manuscripts</h2>
            {loading ? (
              <p className="text-sm text-zinc-500">Loading…</p>
            ) : manuscripts.length === 0 ? (
              <EmptyState title="No manuscripts yet" body="Draft one above." />
            ) : (
              <div className="space-y-3">
                {manuscripts.map((m) => (
                  <ManuscriptCard key={m.id} ms={m} onReviewed={() => void loadData()} />
                ))}
              </div>
            )}
          </div>

          {advanceTasks.length > 0 && (
            <Card>
              <CardHeader
                title="🔗 Advance pipeline (task-linked)"
                sub="Moves the active task forward. Runs here are linked to the task."
              />
              <CardBody className="space-y-4">
                <Field label="Task">
                  <Select value={advTaskId} onChange={(e) => setAdvTaskId(e.target.value)}>
                    <option value="">— Select a task —</option>
                    {advanceTasks.map((t) => (
                      <option key={t.task_id} value={t.task_id}>
                        {t.query.slice(0, 50)}… ({shortId(t.task_id)} [{t.status}])
                      </option>
                    ))}
                  </Select>
                </Field>
                {advTask?.status === 'failed' && (
                  <Alert tone="warning">
                    Task failed — re-attempt the step that failed.
                  </Alert>
                )}
                {advTask && (advTask.status === 'needs_analysis_approval' || advTask.status === 'failed') && (
                  <Button
                    variant="primary"
                    onClick={() => void advance(advTask, 'writing')}
                    loading={advancing === 'writing'}
                  >
                    ✍️ Advance to writing (Agent 6)
                  </Button>
                )}
                {advTask && (advTask.status === 'needs_manuscript_approval' || advTask.status === 'failed') && (
                  <Button
                    variant="primary"
                    onClick={() => void advance(advTask, 'final-audit')}
                    loading={advancing === 'final-audit'}
                  >
                    🛡️ Final audit (Agent 7)
                  </Button>
                )}
              </CardBody>
            </Card>
          )}
        </>
      )}
    </div>
  )
}
