/**
 * Audit & Quality Check — Agent 7 (contract §10).
 * Run full audits, review flags, resolve them, and run numerical
 * consistency checks against extracted evidence. Errors stay visible
 * (Round 5h) — no reload after a failed call.
 */
import { useCallback, useEffect, useState } from 'react'
import { apiGet, apiPost } from '../lib/api'
import { useApp } from '../lib/store'
import type { AuditReport, Evidence, Paper } from '../lib/types'
import { shortId, statusClasses } from '../lib/phases'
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

function summaryNum(report: AuditReport, key: string): number {
  const v = report.summary?.[key]
  return typeof v === 'number' ? v : 0
}

interface NumericFlag {
  severity: string
  category: string
  claim_text?: string | null
}

interface NumericsResponse {
  checked: number
  matched: number
  flags: NumericFlag[]
}

export default function AuditPage() {
  const { projects, projectId, setProjectId, activeTask, pushToast, pushApiError } = useApp()
  const [reports, setReports] = useState<AuditReport[]>([])
  const [reportsLoading, setReportsLoading] = useState(false)
  const [running, setRunning] = useState(false)
  const [resolvingId, setResolvingId] = useState<string | null>(null)

  // Numerical consistency check form
  const [papers, setPapers] = useState<Paper[]>([])
  const [numPaperId, setNumPaperId] = useState<string | null>(null)
  const [label, setLabel] = useState('')
  const [metric, setMetric] = useState('')
  const [value, setValue] = useState('')
  const [location, setLocation] = useState('')
  const [checking, setChecking] = useState(false)
  const [numResult, setNumResult] = useState<NumericsResponse | null>(null)

  const loadReports = useCallback(
    async (pid: string | null) => {
      if (!pid) {
        setReports([])
        return
      }
      setReportsLoading(true)
      try {
        const rows = await apiGet<AuditReport[]>('/audit/reports', { project_id: pid })
        setReports(rows)
      } catch (err) {
        pushApiError(err, 'Could not load audit reports')
      } finally {
        setReportsLoading(false)
      }
    },
    [pushApiError],
  )

  const loadPapers = useCallback(
    async (pid: string | null) => {
      if (!pid) {
        setPapers([])
        setNumPaperId(null)
        return
      }
      try {
        const rows = await apiGet<Paper[]>('/papers', { project_id: pid, limit: 200 })
        setPapers(rows)
        if (rows.length > 0) setNumPaperId(rows[0].id)
      } catch (err) {
        pushApiError(err, 'Could not load papers')
      }
    },
    [pushApiError],
  )

  useEffect(() => {
    void loadReports(projectId)
    void loadPapers(projectId)
  }, [projectId, loadReports, loadPapers])

  async function runAudit() {
    if (!projectId) return
    setRunning(true)
    try {
      const report = await apiPost<AuditReport>('/audit/reports', { project_id: projectId })
      pushToast(`Audit complete: ${report.overall_status}`)
      setReports((prev) => [report, ...prev])
    } catch (err) {
      pushApiError(err, 'Audit failed')
    } finally {
      setRunning(false)
    }
  }

  async function resolveFlag(reportId: string, flagId: string) {
    setResolvingId(flagId)
    try {
      await apiPost<{ flag_id: string; status: string }>(`/audit/flags/${flagId}/resolve`)
      pushToast('Flag resolved.')
      setReports((prev) =>
        prev.map((r) =>
          r.id === reportId
            ? {
                ...r,
                flags: r.flags.map((f) => (f.id === flagId ? { ...f, status: 'resolved' } : f)),
              }
            : r,
        ),
      )
    } catch (err) {
      pushApiError(err, 'Could not resolve flag')
    } finally {
      setResolvingId(null)
    }
  }

  async function checkNumerics() {
    if (!numPaperId || !value.trim()) return
    setChecking(true)
    setNumResult(null)
    try {
      const rows = await apiGet<Evidence[]>('/extraction/evidence', { paper_id: numPaperId, limit: 50 })
      const sourceEvidence = rows.map((e) => ({
        paper_id: e.paper_id,
        sample_size: e.sample_size ?? null,
        paragraph_quote: e.paragraph_quote ?? null,
        page_number: e.page_number ?? null,
        source_url: e.source_url ?? null,
      }))
      const res = await apiPost<NumericsResponse>('/audit/numerics', {
        reported_table: [
          {
            label: label.trim(),
            metric: metric.trim(),
            value: value.trim(),
            paper_id: numPaperId,
            location: location.trim(),
          },
        ],
        source_evidence: sourceEvidence,
      })
      setNumResult(res)
    } catch (err) {
      pushApiError(err, 'Numerical check failed')
    } finally {
      setChecking(false)
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Audit & Quality — Agent 7"
        sub="Independent verification: HIGH-severity flags block progression. Nothing is auto-fixed."
      />

      {activeTask && (
        <Alert tone="info">
          🔗 <strong>Active task:</strong> {activeTask.query.slice(0, 70)} (
          <code>{shortId(activeTask.task_id)}</code> · {activeTask.status}) — use{' '}
          <strong>🔗 Advance pipeline</strong> below to keep runs linked to the task. 🔬 Standalone runs
          above are for exploration only and won&apos;t move the task forward.
        </Alert>
      )}

      <Card>
        <CardBody className="space-y-4">
          <Field label="Project">
            <Select value={projectId ?? ''} onChange={(e) => setProjectId(e.target.value || null)}>
              <option value="">(none)</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </Select>
          </Field>
          <Button variant="primary" onClick={() => void runAudit()} loading={running} disabled={!projectId}>
            🔍 Run full audit
          </Button>
        </CardBody>
      </Card>

      {reportsLoading ? (
        <p className="text-sm text-zinc-500">Loading reports…</p>
      ) : reports.length === 0 ? (
        <EmptyState title="No audit reports yet" body="Run a full audit for the selected project." />
      ) : (
        <div className="space-y-4">
          {reports.map((report) => (
            <Card key={report.id}>
              <CardHeader
                title={
                  <>
                    Report <code>{shortId(report.id)}</code> ·{' '}
                    <Badge className={statusClasses(report.overall_status)}>{report.overall_status}</Badge>
                  </>
                }
              />
              <CardBody className="space-y-3">
                <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-zinc-600 dark:text-zinc-300">
                  <span>🔴 High: <strong>{summaryNum(report, 'flags_high')}</strong></span>
                  <span>🟠 Medium: <strong>{summaryNum(report, 'flags_medium')}</strong></span>
                  <span>
                    Papers audited: <strong>{summaryNum(report, 'papers_audited')}</strong>
                  </span>
                  <span>
                    Unverified evidence: <strong>{summaryNum(report, 'evidence_unverified')}</strong>
                  </span>
                </p>
                {report.overall_status === 'blocked' && (
                  <Alert tone="error">
                    ⛔ BLOCKED — resolve high-severity flags before the pipeline can proceed.
                  </Alert>
                )}
                {report.flags.length === 0 ? (
                  <p className="text-sm text-zinc-500">No flags in this report.</p>
                ) : (
                  <div className="space-y-3">
                    {report.flags.map((flag) => (
                      <Card key={flag.id}>
                        <CardBody className="space-y-2">
                          <p className="flex flex-wrap items-center gap-2 text-sm">
                            <Badge className={statusClasses(flag.severity)}>{flag.severity}</Badge>
                            <code className="rounded bg-zinc-100 px-1 text-xs dark:bg-zinc-800">
                              {flag.category}
                            </code>
                            <span className="text-zinc-500 dark:text-zinc-400">{flag.status}</span>
                          </p>
                          {flag.claim_text && (
                            <p className="text-sm text-zinc-700 dark:text-zinc-200">{flag.claim_text}</p>
                          )}
                          {flag.expected && (
                            <p className="text-sm text-zinc-500 dark:text-zinc-400">
                              Expected: {flag.expected}
                            </p>
                          )}
                          {flag.found && (
                            <p className="text-sm text-zinc-500 dark:text-zinc-400">Found: {flag.found}</p>
                          )}
                          {flag.passage_text && (
                            <blockquote className="border-l-4 border-zinc-300 pl-3 text-sm italic text-zinc-600 dark:border-zinc-700 dark:text-zinc-300">
                              {flag.passage_text.slice(0, 400)}
                            </blockquote>
                          )}
                          <p className="text-sm text-zinc-500 dark:text-zinc-400">
                            p. <strong>{flag.page_number ?? '?'}</strong>
                            {flag.source_link && (
                              <>
                                {' · '}
                                <a
                                  href={flag.source_link}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="text-teal-600 underline dark:text-teal-400"
                                >
                                  🔗 source
                                </a>
                              </>
                            )}
                          </p>
                          {flag.status === 'open' && (
                            <Button
                              variant="success"
                              size="sm"
                              onClick={() => void resolveFlag(report.id, flag.id)}
                              loading={resolvingId === flag.id}
                            >
                              ✔ Mark resolved
                            </Button>
                          )}
                        </CardBody>
                      </Card>
                    ))}
                  </div>
                )}
              </CardBody>
            </Card>
          ))}
        </div>
      )}

      <Card>
        <CardHeader title="Numerical consistency check" />
        <CardBody className="space-y-4">
          {papers.length === 0 ? (
            <EmptyState
              title="No papers in this project"
              body="Add papers to the project first (Discovery tab)."
            />
          ) : (
            <>
              <Field label="Paper">
                <Select value={numPaperId ?? ''} onChange={(e) => setNumPaperId(e.target.value || null)}>
                  {papers.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.title.slice(0, 60)}
                    </option>
                  ))}
                </Select>
              </Field>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Label">
                  <Input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="e.g. Study 1 sample" />
                </Field>
                <Field label="Metric">
                  <Input value={metric} onChange={(e) => setMetric(e.target.value)} placeholder="e.g. sample size n" />
                </Field>
                <Field label="Reported value" required>
                  <Input value={value} onChange={(e) => setValue(e.target.value)} placeholder="e.g. 250" />
                </Field>
                <Field label="Location">
                  <Input value={location} onChange={(e) => setLocation(e.target.value)} placeholder="e.g. Table 2" />
                </Field>
              </div>
              <Button
                variant="primary"
                onClick={() => void checkNumerics()}
                loading={checking}
                disabled={!value.trim() || !numPaperId}
              >
                Check against extraction
              </Button>
              {numResult && (
                <div className="space-y-2">
                  <p className="text-sm">
                    Checked <strong>{numResult.checked}</strong>, matched <strong>{numResult.matched}</strong>.
                  </p>
                  {numResult.flags.map((f, i) => (
                    <Alert key={`${f.category}-${i}`} tone="warning">
                      <Badge className={statusClasses(f.severity)}>{f.severity}</Badge>{' '}
                      <code>{f.category}</code> — {f.claim_text}
                    </Alert>
                  ))}
                </div>
              )}
            </>
          )}
        </CardBody>
      </Card>
    </div>
  )
}
