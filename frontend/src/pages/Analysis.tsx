/**
 * Analysis — Agent 5 (contract §11).
 * Standalone CSV analysis runs + task-linked advance to analysis.
 * Every number is computed from the uploaded data; the exact
 * reproduction script is saved with each run.
 */
import { useCallback, useEffect, useState } from 'react'
import {
  apiDownload,
  apiGet,
  apiPost,
  apiPostForm,
  readCsvHeader,
} from '../lib/api'
import { useApp } from '../lib/store'
import type { AnalysisRun, Task } from '../lib/types'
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
  JsonView,
  PageHeader,
  Select,
} from '../components/ui'

export const ANALYSIS_TYPES = [
  'descriptive',
  'full_suite',
  'ttest',
  'anova',
  'chi2',
  'correlation',
  'regression',
] as const

export type AnalysisType = (typeof ANALYSIS_TYPES)[number]

const AUTO_DETECT = '(auto-detect)'

/** Column picker: a dropdown of CSV columns when known, else a free text input. */
function ColField({
  label,
  value,
  onChange,
  columns,
  hint,
}: {
  label: string
  value: string
  onChange: (v: string) => void
  columns: string[]
  hint?: string
}) {
  return (
    <Field label={label} hint={hint}>
      {columns.length > 0 ? (
        <Select value={value} onChange={(e) => onChange(e.target.value)}>
          <option value="">— select a column —</option>
          {columns.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </Select>
      ) : (
        <Input
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder="column name"
        />
      )}
    </Field>
  )
}

/** Multi-column picker: a multi-select when columns are known, else comma-separated text. */
function ColsField({
  label,
  values,
  onChange,
  columns,
  hint,
}: {
  label: string
  values: string[]
  onChange: (v: string[]) => void
  columns: string[]
  hint?: string
}) {
  if (columns.length > 0) {
    return (
      <Field label={label} hint={hint}>
        <select
          multiple
          size={Math.min(6, columns.length)}
          value={values}
          onChange={(e) =>
            onChange(Array.from(e.target.selectedOptions).map((o) => o.value))
          }
          className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 focus:border-teal-500 focus:outline-none focus:ring-2 focus:ring-teal-500/30 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
        >
          {columns.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
      </Field>
    )
  }
  return (
    <Field label={label} hint={hint ?? 'Comma-separated column names'}>
      <Input
        value={values.join(', ')}
        onChange={(e) =>
          onChange(e.target.value.split(',').map((s) => s.trim()).filter(Boolean))
        }
        placeholder="col_a, col_b"
      />
    </Field>
  )
}

export interface AnalysisConfigState {
  type: AnalysisType
  outcome: string
  groupCol: string
  valueCol: string
  col1: string
  col2: string
  cols: string[]
  predictors: string[]
}

export function emptyAnalysisConfig(): AnalysisConfigState {
  return {
    type: 'descriptive',
    outcome: AUTO_DETECT,
    groupCol: '',
    valueCol: '',
    col1: '',
    col2: '',
    cols: [],
    predictors: [],
  }
}

/** Build the `config` JSON for the backend from the form state. */
export function buildAnalysisConfig(s: AnalysisConfigState): Record<string, unknown> {
  switch (s.type) {
    case 'descriptive':
      return {}
    case 'full_suite':
      // Round 5i lesson: "(auto-detect)" sends NO outcome key, so the
      // backend picks it by name hints instead of an ID column.
      return s.outcome && s.outcome !== AUTO_DETECT ? { outcome: s.outcome } : {}
    case 'ttest':
    case 'anova':
      return { group_col: s.groupCol, value_col: s.valueCol }
    case 'chi2':
      return { col1: s.col1, col2: s.col2 }
    case 'correlation':
      return { cols: s.cols }
    case 'regression':
      return { outcome: s.outcome, predictors: s.predictors }
    default:
      return {}
  }
}

/**
 * Shared analysis-config form (contract §11), used twice: standalone
 * and task-linked. `columns` come from the uploaded CSV header.
 */
export function AnalysisConfigForm({
  state,
  onChange,
  columns,
}: {
  state: AnalysisConfigState
  onChange: (s: AnalysisConfigState) => void
  columns: string[]
}) {
  const set = (patch: Partial<AnalysisConfigState>) => onChange({ ...state, ...patch })
  const t = state.type
  return (
    <div className="space-y-3">
      <Field label="Analysis type">
        <Select
          value={t}
          onChange={(e) => set({ type: e.target.value as AnalysisType })}
        >
          {ANALYSIS_TYPES.map((a) => (
            <option key={a} value={a}>
              {a}
            </option>
          ))}
        </Select>
      </Field>

      {t === 'full_suite' && (
        <Field
          label="Outcome column (optional — auto-detect)"
          hint="Descriptives + correlations + regression in one run. Outcome auto-detected (override below if needed)."
        >
          {columns.length > 0 ? (
            <Select
              value={state.outcome}
              onChange={(e) => set({ outcome: e.target.value })}
            >
              <option value={AUTO_DETECT}>{AUTO_DETECT}</option>
              {columns.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </Select>
          ) : (
            <Input
              value={state.outcome === AUTO_DETECT ? '' : state.outcome}
              onChange={(e) => set({ outcome: e.target.value || AUTO_DETECT })}
              placeholder="(auto-detect) — or type an outcome column"
            />
          )}
        </Field>
      )}

      {(t === 'ttest' || t === 'anova') && (
        <div className="grid gap-3 sm:grid-cols-2">
          <ColField
            label="Group column (2 groups)"
            value={state.groupCol}
            onChange={(v) => set({ groupCol: v })}
            columns={columns}
          />
          <ColField
            label="Value column (numeric)"
            value={state.valueCol}
            onChange={(v) => set({ valueCol: v })}
            columns={columns}
          />
        </div>
      )}

      {t === 'chi2' && (
        <div className="grid gap-3 sm:grid-cols-2">
          <ColField
            label="Column 1"
            value={state.col1}
            onChange={(v) => set({ col1: v })}
            columns={columns}
          />
          <ColField
            label="Column 2"
            value={state.col2}
            onChange={(v) => set({ col2: v })}
            columns={columns}
          />
        </div>
      )}

      {t === 'correlation' && (
        <ColsField
          label="Columns"
          values={state.cols}
          onChange={(v) => set({ cols: v })}
          columns={columns}
        />
      )}

      {t === 'regression' && (
        <div className="space-y-3">
          <ColField
            label="Outcome column"
            value={state.outcome === AUTO_DETECT ? '' : state.outcome}
            onChange={(v) => set({ outcome: v })}
            columns={columns}
          />
          <ColsField
            label="Predictors"
            values={state.predictors}
            onChange={(v) => set({ predictors: v })}
            columns={columns}
          />
        </div>
      )}
    </div>
  )
}

/** Contract §17 task banner (also used on Writing). */
export function TaskBanner({ task }: { task: Task | null }) {
  if (!task) return null
  return (
    <Alert tone="info">
      🔗 <strong>Active task:</strong> {task.query.slice(0, 70)} (
      <code>{shortId(task.task_id)}</code> · {task.status}) — use{' '}
      <strong>🔗 Advance pipeline</strong> below to keep runs linked to the
      task. 🔬 Standalone runs above are for exploration only and won&apos;t
      move the task forward.
    </Alert>
  )
}

function ProjectSelect() {
  const { projects, projectId, setProjectId } = useApp()
  return (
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
  )
}

function RunCard({ run, onReviewed }: { run: AnalysisRun; onReviewed: () => void }) {
  const { pushToast, pushApiError } = useApp()
  const [busy, setBusy] = useState<'approve' | 'reject' | 'script' | null>(null)
  const [showCleaning, setShowCleaning] = useState(false)
  const [showResults, setShowResults] = useState(false)

  async function review(approved: boolean) {
    setBusy(approved ? 'approve' : 'reject')
    try {
      await apiPost<AnalysisRun>(`/analysis/runs/${run.id}/review`, { approved })
      pushToast(approved ? 'Run approved.' : 'Run rejected.')
      onReviewed()
    } catch (err) {
      // Round 5h: no reload on failure — the error banner stays visible.
      pushApiError(err, 'Could not review run')
    } finally {
      setBusy(null)
    }
  }

  async function downloadScript() {
    setBusy('script')
    try {
      // Silently skipped on failure (contract §11).
      await apiDownload(`/analysis/runs/${run.id}/script`, `run_${shortId(run.id)}.py`)
    } catch {
      /* silent */
    } finally {
      setBusy(null)
    }
  }

  const nRows = run.cleaning_report?.n_rows_clean
  return (
    <Card>
      <CardBody className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <strong className="text-zinc-900 dark:text-zinc-50">
            {run.dataset_name ?? 'Untitled dataset'}
          </strong>
          <code className="rounded bg-zinc-100 px-1.5 py-0.5 text-xs dark:bg-zinc-800">
            {run.analysis_type}
          </code>
          <Badge className={statusClasses(run.approval_status)}>{run.approval_status}</Badge>
          <span className="ml-auto text-xs text-zinc-500 dark:text-zinc-400">
            {fmtDate(run.created_at)}
          </span>
        </div>
        <p className="text-xs text-zinc-500 dark:text-zinc-400">
          checksum <code>{(run.dataset_checksum ?? '').slice(0, 16)}…</code> · run{' '}
          <code>{shortId(run.id)}</code>
          {typeof nRows === 'number' && <> · {nRows} clean rows</>}
        </p>

        <div className="space-y-2">
          <div>
            <button
              type="button"
              onClick={() => setShowCleaning((v) => !v)}
              aria-expanded={showCleaning}
              className="text-sm font-medium text-teal-600 underline dark:text-teal-400"
            >
              {showCleaning ? '▾' : '▸'} Cleaning report
            </button>
            {showCleaning && <JsonView data={run.cleaning_report} />}
          </div>
          <div>
            <button
              type="button"
              onClick={() => setShowResults((v) => !v)}
              aria-expanded={showResults}
              className="text-sm font-medium text-teal-600 underline dark:text-teal-400"
            >
              {showResults ? '▾' : '▸'} Results
            </button>
            {showResults && <JsonView data={run.results} />}
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" size="sm" onClick={downloadScript} loading={busy === 'script'}>
            ⬇ Repro script
          </Button>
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

const ADVANCE_STATUSES = ['needs_protocol_approval', 'verified', 'failed']

export default function AnalysisPage() {
  const { projectId, activeTask, tasks, pushToast, pushApiError, refreshTasks } = useApp()
  const [runs, setRuns] = useState<AnalysisRun[]>([])
  const [loading, setLoading] = useState(false)

  // Standalone form state
  const [file, setFile] = useState<File | null>(null)
  const [columns, setColumns] = useState<string[]>([])
  const [config, setConfig] = useState<AnalysisConfigState>(emptyAnalysisConfig)
  const [running, setRunning] = useState(false)

  // Task-linked form state
  const [advTaskId, setAdvTaskId] = useState('')
  const [advFile, setAdvFile] = useState<File | null>(null)
  const [advColumns, setAdvColumns] = useState<string[]>([])
  const [advConfig, setAdvConfig] = useState<AnalysisConfigState>(emptyAnalysisConfig)
  const [advancing, setAdvancing] = useState(false)

  const loadRuns = useCallback(async () => {
    if (!projectId) {
      setRuns([])
      return
    }
    setLoading(true)
    try {
      const rows = await apiGet<AnalysisRun[]>('/analysis/runs', { project_id: projectId })
      setRuns(rows)
    } catch (err) {
      pushApiError(err, 'Could not load analysis runs')
    } finally {
      setLoading(false)
    }
  }, [projectId, pushApiError])

  useEffect(() => {
    void loadRuns()
  }, [loadRuns])

  async function onFilePicked(f: File | null) {
    setFile(f)
    setColumns(f ? await readCsvHeader(f) : [])
  }

  async function onAdvFilePicked(f: File | null) {
    setAdvFile(f)
    setAdvColumns(f ? await readCsvHeader(f) : [])
  }

  async function runAnalysis() {
    if (!file || !projectId) return
    setRunning(true)
    try {
      const run = await apiPostForm<AnalysisRun>(
        '/analysis/runs',
        {
          project_id: projectId,
          analysis_type: config.type,
          config: JSON.stringify(buildAnalysisConfig(config)),
        },
        'file',
        file,
      )
      const n = run.cleaning_report?.n_rows_clean
      pushToast(
        typeof n === 'number' ? `Run complete: ${n} clean rows.` : 'Run complete.',
      )
      setFile(null)
      setColumns([])
      await loadRuns()
    } catch (err) {
      pushApiError(err, 'Could not run analysis')
    } finally {
      setRunning(false)
    }
  }

  async function advanceToAnalysis() {
    if (!advFile || !advTaskId) return
    setAdvancing(true)
    try {
      await apiPostForm<Task>(
        `/supervisor/tasks/${advTaskId}/advance-to-analysis`,
        {
          analysis_type: advConfig.type,
          config: JSON.stringify(buildAnalysisConfig(advConfig)),
        },
        'file',
        advFile,
      )
      pushToast('Task advanced to analysis.')
      setAdvFile(null)
      setAdvColumns([])
      await refreshTasks()
      await loadRuns()
    } catch (err) {
      // Round 5h: stay on the page — the error banner stays visible.
      pushApiError(err, 'Could not advance task to analysis')
    } finally {
      setAdvancing(false)
    }
  }

  const advanceTasks = tasks.filter((t) => ADVANCE_STATUSES.includes(t.status))

  return (
    <div className="space-y-6">
      <PageHeader
        title="Analysis — Agent 5"
        sub="Every number is computed from your uploaded data. The exact reproduction script is saved with each run."
      />

      <TaskBanner task={activeTask} />
      <ProjectSelect />

      {!projectId ? (
        <EmptyState title="Select a project" body="Pick a project above to run or review analyses." />
      ) : (
        <>
          <Card>
            <CardHeader title="🔬 New analysis run (standalone exploration)" />
            <CardBody className="space-y-4">
              <Field label="Dataset (CSV)">
                <Input
                  type="file"
                  accept=".csv,text/csv"
                  onChange={(e) => void onFilePicked(e.target.files?.[0] ?? null)}
                />
              </Field>
              <AnalysisConfigForm state={config} onChange={setConfig} columns={columns} />
              <Button
                variant="primary"
                onClick={runAnalysis}
                loading={running}
                disabled={!file}
              >
                ▶ Run analysis
              </Button>
            </CardBody>
          </Card>

          <div>
            <h2 className="mb-3 text-lg font-semibold text-zinc-900 dark:text-zinc-50">
              Analysis runs
            </h2>
            {loading ? (
              <p className="text-sm text-zinc-500">Loading…</p>
            ) : runs.length === 0 ? (
              <EmptyState title="No analysis runs yet" body="Upload a CSV above and run an analysis." />
            ) : (
              <div className="space-y-3">
                {runs.map((r) => (
                  <RunCard key={r.id} run={r} onReviewed={() => void loadRuns()} />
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
                <Field label="Dataset (CSV) for pipeline">
                  <Input
                    type="file"
                    accept=".csv,text/csv"
                    onChange={(e) => void onAdvFilePicked(e.target.files?.[0] ?? null)}
                  />
                </Field>
                <AnalysisConfigForm state={advConfig} onChange={setAdvConfig} columns={advColumns} />
                <Button
                  variant="primary"
                  onClick={advanceToAnalysis}
                  loading={advancing}
                  disabled={!advFile || !advTaskId}
                >
                  📊 Advance to analysis (Agent 5)
                </Button>
              </CardBody>
            </Card>
          )}
        </>
      )}
    </div>
  )
}
