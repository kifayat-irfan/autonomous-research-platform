/**
 * Tasks & Approvals (contract §7 + §16): run the supervised pipeline,
 * approve each gate, and advance the task through the phase machine.
 * Errors stay visible (Round 5h) — refreshTasks() runs only on success.
 */
import { useEffect, useState } from 'react'
import { apiGet, apiPost } from '../lib/api'
import { shortId, statusClasses } from '../lib/phases'
import { useApp } from '../lib/store'
import type { Gap, Task } from '../lib/types'
import Wizard from '../components/Wizard'
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  ConfirmDialog,
  EmptyState,
  Field,
  Input,
  PageHeader,
  Select,
} from '../components/ui'

const DESIGN_TYPES = ['mixed_methods', 'survey', 'experimental', 'observational'] as const

function TaskCard({ task }: { task: Task }) {
  const { pushToast, pushApiError, refreshTasks } = useApp()
  const [open, setOpen] = useState(false)
  const [logOpen, setLogOpen] = useState(false)
  const [note, setNote] = useState('')
  const [designType, setDesignType] = useState<string>('mixed_methods')
  const [busy, setBusy] = useState(false)
  const [confirmRetry, setConfirmRetry] = useState(false)
  const [gaps, setGaps] = useState<Gap[] | null>(null)

  // For a verified task, find out whether Phase 2 already produced gaps.
  useEffect(() => {
    if (!open || task.status !== 'verified') return
    let cancelled = false
    apiGet<Gap[]>('/gaps', { task_id: task.task_id })
      .then((rows) => {
        if (!cancelled) setGaps(rows)
      })
      .catch((err: unknown) => {
        if (!cancelled) pushApiError(err, 'Could not load gaps for this task')
      })
    return () => {
      cancelled = true
    }
  }, [open, task.status, task.task_id, pushApiError])

  async function runAction(path: string, body: unknown, toastMsg?: string) {
    setBusy(true)
    try {
      await apiPost(path, body)
      if (toastMsg) pushToast(toastMsg)
      await refreshTasks()
    } catch (err) {
      pushApiError(err, 'Action failed')
    } finally {
      setBusy(false)
    }
  }

  const id = task.task_id
  const actions = (
    <>
      {task.status === 'needs_approval' && (
        <div className="space-y-2">
          <Field label="Note">
            <Input
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Optional note for the decision"
              aria-label={`Note for task ${shortId(id)}`}
            />
          </Field>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="success"
              size="sm"
              loading={busy}
              onClick={() => void runAction(`/supervisor/tasks/${id}/approve`, { approved: true, note }, 'Task approved.')}
            >
              Approve
            </Button>
            <Button
              variant="danger"
              size="sm"
              loading={busy}
              onClick={() => void runAction(`/supervisor/tasks/${id}/approve`, { approved: false, note }, 'Task rejected.')}
            >
              Reject
            </Button>
          </div>
        </div>
      )}
      {task.status === 'needs_pdf_upload' && (
        <div className="space-y-2">
          <Alert tone="info">Upload missing PDFs in the Discovery tab, then:</Alert>
          <Button
            variant="primary"
            size="sm"
            loading={busy}
            onClick={() => void runAction(`/supervisor/tasks/${id}/resume`, undefined, 'Task resumed.')}
          >
            Resume
          </Button>
        </div>
      )}
      {task.status === 'failed' && (
        <div className="space-y-2">
          <Button variant="primary" size="sm" loading={busy} onClick={() => setConfirmRetry(true)}>
            Retry
          </Button>
          <p className="text-xs text-zinc-500 dark:text-zinc-400">
            Tip: if one step failed on bad input, re-attempt that step from its tab (Gaps /
            Protocols / Analysis / Writing) instead — Retry restarts the whole pipeline from
            discovery.
          </p>
          <ConfirmDialog
            open={confirmRetry}
            title="Retry task?"
            body="This restarts the whole pipeline from discovery. If only one step failed, re-attempt that step from its tab instead."
            confirmLabel="Retry"
            onCancel={() => setConfirmRetry(false)}
            onConfirm={() => {
              setConfirmRetry(false)
              void runAction(`/supervisor/tasks/${id}/retry`, undefined, 'Task retry started.')
            }}
          />
        </div>
      )}
      {task.status === 'verified' && (
        <div className="space-y-2">
          {gaps === null ? (
            <p className="text-sm text-zinc-500">Checking for gaps…</p>
          ) : gaps.length === 0 ? (
            <>
              <Alert tone="info">Phase 1 complete. Continue to Phase 2:</Alert>
              <Button
                variant="primary"
                size="sm"
                loading={busy}
                onClick={() =>
                  void runAction(
                    `/supervisor/tasks/${id}/advance-to-gaps`,
                    undefined,
                    'Gap discovery started.',
                  )
                }
              >
                💡 Gap discovery (Agent 3)
              </Button>
            </>
          ) : (
            <Alert tone="success">Phase 2 pipeline finished for this task.</Alert>
          )}
        </div>
      )}
      {task.status === 'needs_gap_approval' && (
        <div className="space-y-2">
          <Alert tone="info">Review gaps in the Gaps &amp; Novelty tab, then:</Alert>
          <Field label="Design type">
            <Select
              value={designType}
              onChange={(e) => setDesignType(e.target.value)}
              aria-label={`Design type for task ${shortId(id)}`}
            >
              {DESIGN_TYPES.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </Select>
          </Field>
          <Button
            variant="primary"
            size="sm"
            loading={busy}
            onClick={() =>
              void runAction(
                `/supervisor/tasks/${id}/advance-to-design`,
                { design_type: designType },
                'Advanced to design.',
              )
            }
          >
            📋 Advance to design (Agent 4)
          </Button>
        </div>
      )}
      {task.status === 'needs_protocol_approval' && (
        <div className="space-y-2">
          <Alert tone="info">Review protocols in Protocols, then:</Alert>
          <Button
            variant="primary"
            size="sm"
            loading={busy}
            onClick={() =>
              void runAction(
                `/supervisor/tasks/${id}/advance-to-audit`,
                undefined,
                'Advanced to audit.',
              )
            }
          >
            🛡️ Advance to audit (Agent 7)
          </Button>
          <p className="text-xs text-zinc-500 dark:text-zinc-400">
            Or continue to Phase 3: upload the dataset in the Analysis tab and advance from there.
          </p>
        </div>
      )}
      {task.status === 'needs_analysis_approval' && (
        <div className="space-y-2">
          <Alert tone="info">Review results in the Analysis tab, then:</Alert>
          <Button
            variant="primary"
            size="sm"
            loading={busy}
            onClick={() =>
              void runAction(
                `/supervisor/tasks/${id}/advance-to-writing`,
                {},
                'Advanced to writing.',
              )
            }
          >
            ✍️ Advance to writing (Agent 6)
          </Button>
        </div>
      )}
      {task.status === 'needs_manuscript_approval' && (
        <div className="space-y-2">
          <Alert tone="info">Review the draft in the Writing tab, then:</Alert>
          <Button
            variant="primary"
            size="sm"
            loading={busy}
            onClick={() =>
              void runAction(
                `/supervisor/tasks/${id}/advance-to-final-audit`,
                undefined,
                'Final audit started.',
              )
            }
          >
            🛡️ Final audit (Agent 7)
          </Button>
        </div>
      )}
      {task.status === 'blocked' && (
        <Alert tone="error">
          Blocked by high-severity audit flags. See Audit &amp; Quality tab.
        </Alert>
      )}
    </>
  )

  return (
    <Card>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full flex-wrap items-center gap-2 px-5 py-3 text-left"
        aria-expanded={open}
      >
        <Badge className={statusClasses(task.status)}>{task.status}</Badge>
        <span className="font-medium text-zinc-900 dark:text-zinc-50">
          {task.query.slice(0, 70)}
        </span>
        <span className="text-sm text-zinc-500 dark:text-zinc-400">({shortId(task.task_id)})</span>
        <span aria-hidden className="ml-auto text-zinc-400">
          {open ? '▾' : '▸'}
        </span>
      </button>
      {open && (
        <CardBody className="space-y-4 border-t border-zinc-200 dark:border-zinc-800">
          <div className="grid gap-4 md:grid-cols-2">
            <div className="text-sm text-zinc-700 dark:text-zinc-300">
              <strong>Agent:</strong> <code>{task.agent_name}</code> · <strong>Duration:</strong>{' '}
              {task.duration_seconds != null ? `${task.duration_seconds}s` : '—'}
            </div>
            <div>{actions}</div>
          </div>
          {task.error && <Alert tone="error">{task.error}</Alert>}
          <div>
            <button
              type="button"
              onClick={() => setLogOpen((v) => !v)}
              className="text-sm font-medium text-zinc-700 underline dark:text-zinc-300"
              aria-expanded={logOpen}
            >
              📜 Execution log (provenance trail)
            </button>
            {logOpen && (
              <pre className="mt-2 max-h-80 overflow-auto rounded-lg bg-zinc-100 p-3 font-mono text-xs text-zinc-800 dark:bg-zinc-950 dark:text-zinc-200">
                {task.execution_log || '(empty)'}
              </pre>
            )}
          </div>
        </CardBody>
      )}
    </Card>
  )
}

export default function TasksPage() {
  const { tasks, projects, activeTask, pushToast, pushApiError, refreshTasks } = useApp()
  const [query, setQuery] = useState('')
  const [formProjectId, setFormProjectId] = useState('')
  const [creating, setCreating] = useState(false)

  // Wizard task: the active task, or — when nothing is active — the latest
  // verified task, so a finished pipeline can show as complete.
  const wizardTask =
    activeTask ?? [...tasks].reverse().find((t) => t.status === 'verified') ?? null
  const [wizardGaps, setWizardGaps] = useState<Gap[] | null>(null)

  useEffect(() => {
    if (!wizardTask || wizardTask.status !== 'verified') {
      setWizardGaps(null)
      return
    }
    let cancelled = false
    apiGet<Gap[]>('/gaps', { task_id: wizardTask.task_id })
      .then((rows) => {
        if (!cancelled) setWizardGaps(rows)
      })
      .catch(() => {
        if (!cancelled) setWizardGaps(null)
      })
    return () => {
      cancelled = true
    }
  }, [wizardTask?.task_id, wizardTask?.status])

  const allDone = wizardTask?.status === 'verified' && (wizardGaps?.length ?? 0) > 0

  async function runTask() {
    if (!query.trim()) return
    setCreating(true)
    try {
      const body: { query: string; limit: number; project_id?: string } = {
        query: query.trim(),
        limit: 10,
      }
      if (formProjectId) body.project_id = formProjectId
      const t = await apiPost<Task>('/supervisor/tasks', body)
      pushToast(`Task finished as ${t.status} in ${(t.duration_seconds ?? 0).toFixed(1)}s.`)
      setQuery('')
      await refreshTasks()
    } catch (err) {
      pushApiError(err, 'Could not run task')
    } finally {
      setCreating(false)
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Tasks & Approvals"
        sub="Supervisor pipeline: Discovery → Extraction → mandatory researcher approval → Project Memory."
      />

      <Wizard task={wizardTask} allDone={allDone} />

      <Card>
        <CardBody className="space-y-3">
          <Field label="New research task" required>
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="e.g. trust calibration in robotaxis"
              aria-label="New research task"
            />
          </Field>
          {projects.length > 0 && (
            <Field label="Attach to project">
              <Select
                value={formProjectId}
                onChange={(e) => setFormProjectId(e.target.value)}
                aria-label="Attach to project"
              >
                <option value="">None</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          <Button
            variant="primary"
            onClick={() => void runTask()}
            loading={creating}
            disabled={!query.trim()}
          >
            ▶ Run supervised pipeline
          </Button>
        </CardBody>
      </Card>

      <div>
        <h2 className="mb-3 text-lg font-semibold text-zinc-900 dark:text-zinc-50">Tasks</h2>
        {tasks.length === 0 ? (
          <EmptyState title="No tasks yet." />
        ) : (
          <div className="space-y-3">
            {tasks.map((t) => (
              <TaskCard key={t.task_id} task={t} />
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
