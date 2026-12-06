/**
 * Gaps & Novelty (contract §8): gap discovery, novelty challenge,
 * researcher review, task-linked advance to design, and cross-domain
 * ideas (Agent 9). Errors stay visible — refresh only on success.
 */
import { useCallback, useEffect, useState } from 'react'
import { apiGet, apiPost } from '../lib/api'
import { shortId, statusClasses } from '../lib/phases'
import { useApp } from '../lib/store'
import type { ConceptNote, Gap, Task } from '../lib/types'
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  EmptyState,
  Field,
  Input,
  JsonView,
  PageHeader,
  Select,
} from '../components/ui'

const DESIGN_TYPES = ['mixed_methods', 'survey', 'experimental', 'observational'] as const

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function str(v: unknown): string | null {
  return typeof v === 'string' ? v : null
}

interface EvidenceItem {
  title: string
  source_link: string | null
  page_number: number | null
}

function evidenceItems(gap: Gap): EvidenceItem[] {
  return gap.supporting_evidence.filter(isRecord).map((e) => ({
    title: str(e.title) ?? 'Untitled',
    source_link: str(e.source_link),
    page_number: typeof e.page_number === 'number' ? e.page_number : null,
  }))
}

interface CounterResult {
  title: string
  source_link: string | null
  relevance_note: string | null
  source_api: string | null
}

function counterResults(gap: Gap): CounterResult[] {
  return gap.counter_search_results.filter(isRecord).map((r) => ({
    title: str(r.title) ?? 'Untitled',
    source_link: str(r.source_link),
    relevance_note: str(r.relevance_note),
    source_api: str(r.source_api),
  }))
}

interface Citation {
  title: string
  source_link: string | null
}

function citations(v: unknown): Citation[] {
  if (!Array.isArray(v)) return []
  return v.filter(isRecord).map((c) => ({
    title: str(c.title) ?? 'Untitled',
    source_link: str(c.source_link),
  }))
}

function Expander({
  title,
  children,
}: {
  title: string
  children: React.ReactNode
}) {
  const [open, setOpen] = useState(false)
  return (
    <div className="rounded-lg border border-zinc-200 dark:border-zinc-800">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm font-medium text-zinc-800 dark:text-zinc-200"
        aria-expanded={open}
      >
        {title}
        <span aria-hidden className="ml-auto text-zinc-400">
          {open ? '▾' : '▸'}
        </span>
      </button>
      {open && <div className="border-t border-zinc-200 px-3 py-3 dark:border-zinc-800">{children}</div>}
    </div>
  )
}

function GapCard({ gap, onChanged }: { gap: Gap; onChanged: () => void }) {
  const { pushToast, pushApiError } = useApp()
  const [note, setNote] = useState('')
  const [designType, setDesignType] = useState<string>('mixed_methods')
  const [busy, setBusy] = useState(false)

  async function review(approved: boolean) {
    setBusy(true)
    try {
      const body: { approved: boolean; note: string; design_type?: string } = {
        approved,
        note,
      }
      if (approved) body.design_type = designType
      await apiPost<Gap>(`/gaps/${gap.id}/review`, body)
      pushToast(approved ? 'Gap approved.' : 'Gap rejected.')
      onChanged()
    } catch (err) {
      pushApiError(err, 'Could not review gap')
    } finally {
      setBusy(false)
    }
  }

  async function rechallenge() {
    setBusy(true)
    try {
      await apiPost<Gap>(`/gaps/${gap.id}/challenge`)
      pushToast('Counter-search re-run.')
      onChanged()
    } catch (err) {
      pushApiError(err, 'Could not re-run counter-search')
    } finally {
      setBusy(false)
    }
  }

  const evidence = evidenceItems(gap)
  const counter = counterResults(gap)

  return (
    <Card>
      <CardBody className="space-y-3">
        <p className="font-semibold text-zinc-900 dark:text-zinc-50">{gap.gap_statement}</p>
        <div className="flex flex-wrap gap-1.5">
          <Badge className={statusClasses(gap.gap_type)}>{gap.gap_type}</Badge>
          <Badge className={statusClasses(gap.verification_status)}>{gap.verification_status}</Badge>
          <Badge className={statusClasses(gap.researcher_decision)}>
            researcher: {gap.researcher_decision}
          </Badge>
        </div>
        <p className="text-sm text-zinc-600 dark:text-zinc-300">
          Importance <strong>{gap.importance_score ?? '—'}/10</strong> · Feasibility{' '}
          <strong>{gap.feasibility_score ?? '—'}/10</strong>
        </p>
        {gap.researcher_note && (
          <p className="text-sm italic text-zinc-500 dark:text-zinc-400">
            Reviewer note: {gap.researcher_note}
          </p>
        )}
        <Expander title="Known vs unknown">
          <p className="text-sm text-zinc-700 dark:text-zinc-300">
            <strong>Known:</strong> {gap.known_summary || '—'}
          </p>
          <p className="mt-1 text-sm text-zinc-700 dark:text-zinc-300">
            <strong>Unknown:</strong> {gap.unknown_summary || '—'}
          </p>
        </Expander>
        <Expander title={`Supporting evidence (${evidence.length})`}>
          {evidence.length === 0 ? (
            <p className="text-sm text-zinc-500">No supporting evidence.</p>
          ) : (
            <ul className="space-y-1 text-sm">
              {evidence.map((e, i) => (
                <li key={i}>
                  {e.source_link ? (
                    <a
                      href={e.source_link}
                      target="_blank"
                      rel="noreferrer"
                      className="text-teal-600 underline dark:text-teal-400"
                    >
                      {e.title.slice(0, 80)}
                    </a>
                  ) : (
                    e.title.slice(0, 80)
                  )}{' '}
                  (p. {e.page_number ?? '?'})
                </li>
              ))}
            </ul>
          )}
        </Expander>
        <Expander title={`Novelty counter-search (${counter.length})`}>
          {gap.counter_search_query && (
            <p className="mb-2 text-sm text-zinc-500 dark:text-zinc-400">
              query: <code>{gap.counter_search_query}</code>
            </p>
          )}
          {counter.length === 0 ? (
            <p className="text-sm text-zinc-500">No prior-art results returned.</p>
          ) : (
            <ul className="space-y-1 text-sm">
              {counter.map((r, i) => (
                <li key={i}>
                  {r.source_link ? (
                    <a
                      href={r.source_link}
                      target="_blank"
                      rel="noreferrer"
                      className="text-teal-600 underline dark:text-teal-400"
                    >
                      {r.title.slice(0, 80)}
                    </a>
                  ) : (
                    r.title.slice(0, 80)
                  )}
                  {r.relevance_note ? ` · ${r.relevance_note}` : ''}{' '}
                  {r.source_api && <code>{r.source_api}</code>}
                </li>
              ))}
            </ul>
          )}
        </Expander>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Reviewer note">
            <Input
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Why approve or reject?"
              aria-label={`Reviewer note for gap ${shortId(gap.id)}`}
            />
          </Field>
          <Field label="Design">
            <Select
              value={designType}
              onChange={(e) => setDesignType(e.target.value)}
              aria-label={`Design type for gap ${shortId(gap.id)}`}
            >
              {DESIGN_TYPES.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </Select>
          </Field>
          <div className="flex items-end gap-2">
            <Button variant="success" size="sm" loading={busy} onClick={() => void review(true)}>
              Approve
            </Button>
            <Button variant="danger" size="sm" loading={busy} onClick={() => void review(false)}>
              Reject
            </Button>
          </div>
        </div>
        <Button variant="secondary" size="sm" loading={busy} onClick={() => void rechallenge()}>
          🔁 Re-run counter-search
        </Button>
      </CardBody>
    </Card>
  )
}

function ConceptNoteCard({ note, onChanged }: { note: ConceptNote; onChanged: () => void }) {
  const { pushToast, pushApiError } = useApp()
  const [busy, setBusy] = useState(false)

  async function challenge() {
    setBusy(true)
    try {
      await apiPost(`/cross-domain/notes/${note.id}/challenge`)
      pushToast('Novelty challenge started.')
      onChanged()
    } catch (err) {
      pushApiError(err, 'Could not run novelty challenge')
    } finally {
      setBusy(false)
    }
  }

  const sourceCites = citations(note.source_citations)
  const targetCites = citations(note.target_citations)

  return (
    <Card>
      <CardBody className="space-y-3">
        <p className="font-semibold text-zinc-900 dark:text-zinc-50">{note.title}</p>
        <p className="text-sm text-zinc-600 dark:text-zinc-300">
          <Badge className={statusClasses(note.novelty_status)}>{note.novelty_status}</Badge>{' '}
          {note.source_domain ?? '—'} → <strong>{note.target_domain ?? '—'}</strong>
        </p>
        {note.bridge_concept && (
          <p className="text-sm text-zinc-700 dark:text-zinc-300">{note.bridge_concept}</p>
        )}
        {note.shared_mechanism && (
          <p className="text-sm text-zinc-500 dark:text-zinc-400">
            Shared mechanism: {note.shared_mechanism}
          </p>
        )}
        <Expander title="Citations — both domains">
          <p className="text-sm font-semibold text-zinc-800 dark:text-zinc-200">Source domain:</p>
          {sourceCites.length === 0 ? (
            <p className="text-sm text-zinc-500">No source-domain citations retrieved.</p>
          ) : (
            <ul className="mt-1 space-y-1 text-sm">
              {sourceCites.map((c, i) => (
                <li key={i}>
                  {c.source_link ? (
                    <a
                      href={c.source_link}
                      target="_blank"
                      rel="noreferrer"
                      className="text-teal-600 underline dark:text-teal-400"
                    >
                      {c.title.slice(0, 80)}
                    </a>
                  ) : (
                    c.title.slice(0, 80)
                  )}
                </li>
              ))}
            </ul>
          )}
          <p className="mt-2 text-sm font-semibold text-zinc-800 dark:text-zinc-200">Target domain:</p>
          {targetCites.length === 0 ? (
            <p className="text-sm text-zinc-500">No target-domain citations retrieved.</p>
          ) : (
            <ul className="mt-1 space-y-1 text-sm">
              {targetCites.map((c, i) => (
                <li key={i}>
                  {c.source_link ? (
                    <a
                      href={c.source_link}
                      target="_blank"
                      rel="noreferrer"
                      className="text-teal-600 underline dark:text-teal-400"
                    >
                      {c.title.slice(0, 80)}
                    </a>
                  ) : (
                    c.title.slice(0, 80)
                  )}
                </li>
              ))}
            </ul>
          )}
        </Expander>
        <Expander title="Feasibility">
          <JsonView data={note.feasibility} />
        </Expander>
        <Button variant="secondary" size="sm" loading={busy} onClick={() => void challenge()}>
          🔍 Run novelty challenge (Agent 3)
        </Button>
      </CardBody>
    </Card>
  )
}

export default function GapsPage() {
  const { projects, projectId, setProjectId, tasks, activeTask, pushToast, pushApiError, refreshTasks } =
    useApp()
  const [gaps, setGaps] = useState<Gap[]>([])
  const [loadingGaps, setLoadingGaps] = useState(false)
  const [running, setRunning] = useState(false)
  const [notes, setNotes] = useState<ConceptNote[]>([])
  const [targetDomain, setTargetDomain] = useState('')
  const [sourceDomain, setSourceDomain] = useState('')
  const [generating, setGenerating] = useState(false)
  const [advanceTaskId, setAdvanceTaskId] = useState('')
  const [advanceDesign, setAdvanceDesign] = useState<string>('mixed_methods')
  const [advancing, setAdvancing] = useState(false)

  const loadGaps = useCallback(async () => {
    if (!projectId) {
      setGaps([])
      return
    }
    setLoadingGaps(true)
    try {
      setGaps(await apiGet<Gap[]>('/gaps', { project_id: projectId }))
    } catch (err) {
      pushApiError(err, 'Could not load gaps')
    } finally {
      setLoadingGaps(false)
    }
  }, [projectId, pushApiError])

  const loadNotes = useCallback(async () => {
    if (!projectId) {
      setNotes([])
      return
    }
    try {
      setNotes(await apiGet<ConceptNote[]>('/cross-domain/notes', { project_id: projectId }))
    } catch (err) {
      pushApiError(err, 'Could not load cross-domain notes')
    }
  }, [projectId, pushApiError])

  useEffect(() => {
    void loadGaps()
    void loadNotes()
  }, [loadGaps, loadNotes])

  async function runDiscovery() {
    if (!projectId) return
    setRunning(true)
    try {
      const rows = await apiPost<Gap[]>('/gaps/analyze', { project_id: projectId, max_gaps: 5 })
      pushToast(`${rows.length} gap brief(s) generated.`)
      await loadGaps()
    } catch (err) {
      pushApiError(err, 'Could not run gap discovery')
    } finally {
      setRunning(false)
    }
  }

  async function generateIdeas() {
    if (!projectId || !targetDomain.trim()) return
    setGenerating(true)
    try {
      const rows = await apiPost<ConceptNote[]>('/cross-domain/ideas', {
        project_id: projectId,
        target_domain: targetDomain.trim(),
        source_domain: sourceDomain.trim() || null,
        max_ideas: 3,
      })
      pushToast(`${rows.length} concept note(s) drafted.`)
      await loadNotes()
    } catch (err) {
      pushApiError(err, 'Could not generate cross-domain ideas')
    } finally {
      setGenerating(false)
    }
  }

  const advanceTasks = tasks.filter((t) => ['needs_gap_approval', 'failed'].includes(t.status))
  const selectedAdvanceTask: Task | undefined =
    advanceTasks.find((t) => t.task_id === advanceTaskId) ?? advanceTasks[0]

  async function advanceToDesign() {
    if (!selectedAdvanceTask) return
    setAdvancing(true)
    try {
      await apiPost(`/supervisor/tasks/${selectedAdvanceTask.task_id}/advance-to-design`, {
        design_type: advanceDesign,
      })
      pushToast('Advanced to design.')
      await refreshTasks()
    } catch (err) {
      pushApiError(err, 'Could not advance to design')
    } finally {
      setAdvancing(false)
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Gaps & Novelty"
        sub="Every gap is challenged against prior art before you see a novelty claim. Disproved gaps cannot be approved."
      />

      {activeTask && (
        <Alert tone="info">
          🔗 <strong>Active task:</strong> {activeTask.query.slice(0, 70)} (
          <code>{shortId(activeTask.task_id)}</code> · {activeTask.status}) — use{' '}
          <strong>Advance pipeline</strong> below to keep runs linked to the task. Standalone runs
          above are for exploration only and won&apos;t move the task forward.
        </Alert>
      )}

      {projects.length === 0 ? (
        <EmptyState title="No projects yet" body="Create a project from the Home tab first." />
      ) : (
        <>
          <Field label="Project">
            <Select
              value={projectId ?? ''}
              onChange={(e) => setProjectId(e.target.value || null)}
              aria-label="Project"
            >
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </Select>
          </Field>

          <div>
            <Button variant="primary" onClick={() => void runDiscovery()} loading={running}>
              🔍 Run gap discovery
            </Button>
          </div>

          <div>
            <h2 className="mb-3 text-lg font-semibold text-zinc-900 dark:text-zinc-50">Gap briefs</h2>
            {loadingGaps ? (
              <p className="text-sm text-zinc-500">Loading…</p>
            ) : gaps.length === 0 ? (
              <EmptyState title="No gap briefs yet" body="Run gap discovery above." />
            ) : (
              <div className="space-y-3">
                {gaps.map((g) => (
                  <GapCard key={g.id} gap={g} onChanged={() => void loadGaps()} />
                ))}
              </div>
            )}
          </div>

          <Card>
            <CardBody className="space-y-3">
              <h2 className="text-lg font-semibold text-zinc-900 dark:text-zinc-50">
                🔗 Advance pipeline (task-linked)
              </h2>
              <p className="text-sm text-zinc-500 dark:text-zinc-400">
                Moves the active task forward. Runs here are linked to the task.
              </p>
              {advanceTasks.length === 0 ? (
                <p className="text-sm text-zinc-500">No tasks waiting on gap decisions.</p>
              ) : (
                <div className="grid gap-3 sm:grid-cols-3">
                  <Field label="Task awaiting gap decisions">
                    <Select
                      value={selectedAdvanceTask?.task_id ?? ''}
                      onChange={(e) => setAdvanceTaskId(e.target.value)}
                      aria-label="Task awaiting gap decisions"
                    >
                      {advanceTasks.map((t) => (
                        <option key={t.task_id} value={t.task_id}>
                          {t.query.slice(0, 50)}… ({shortId(t.task_id)})
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="Design type">
                    <Select
                      value={advanceDesign}
                      onChange={(e) => setAdvanceDesign(e.target.value)}
                      aria-label="Design type"
                    >
                      {DESIGN_TYPES.map((d) => (
                        <option key={d} value={d}>
                          {d}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <div className="flex items-end">
                    <Button
                      variant="primary"
                      loading={advancing}
                      onClick={() => void advanceToDesign()}
                    >
                      📋 Advance to design (Agent 4)
                    </Button>
                  </div>
                </div>
              )}
            </CardBody>
          </Card>

          <Card>
            <CardBody className="space-y-4">
              <h2 className="text-lg font-semibold text-zinc-900 dark:text-zinc-50">
                🔀 Cross-domain ideas — Agent 9
              </h2>
              <p className="text-sm text-zinc-500 dark:text-zinc-400">
                Ideas are hypotheses pending Agent 3 novelty search — never findings.
              </p>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Target domain" required>
                  <Input
                    value={targetDomain}
                    onChange={(e) => setTargetDomain(e.target.value)}
                    placeholder="e.g. autonomous logistics"
                    aria-label="Target domain"
                  />
                </Field>
                <Field label="Source domain label (optional)">
                  <Input
                    value={sourceDomain}
                    onChange={(e) => setSourceDomain(e.target.value)}
                    aria-label="Source domain label (optional)"
                  />
                </Field>
              </div>
              <Button
                variant="primary"
                onClick={() => void generateIdeas()}
                loading={generating}
                disabled={!targetDomain.trim()}
              >
                💡 Generate cross-domain ideas
              </Button>
              {notes.length > 0 && (
                <div className="space-y-3">
                  {notes.map((n) => (
                    <ConceptNoteCard key={n.id} note={n} onChanged={() => void loadNotes()} />
                  ))}
                </div>
              )}
            </CardBody>
          </Card>
        </>
      )}
    </div>
  )
}
