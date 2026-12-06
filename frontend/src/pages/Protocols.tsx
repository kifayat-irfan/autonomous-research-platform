/**
 * Protocols & Measurement (contract §9): protocol review, measurement
 * model, ethics checklist, regeneration, and task-linked advance to
 * audit. Errors stay visible — refresh only on success.
 */
import { useCallback, useEffect, useState } from 'react'
import { apiGet, apiPost } from '../lib/api'
import { shortId, statusClasses } from '../lib/phases'
import { useApp } from '../lib/store'
import type { Protocol, Task } from '../lib/types'
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  EmptyState,
  Field,
  Input,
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

function strList(v: unknown): string[] {
  if (!Array.isArray(v)) return []
  return v.filter((x): x is string => typeof x === 'string')
}

function titleCaseKey(key: string): string {
  return key
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase())
}

function Expander({ title, children }: { title: string; children: React.ReactNode }) {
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
      {open && (
        <div className="border-t border-zinc-200 px-3 py-3 dark:border-zinc-800">{children}</div>
      )}
    </div>
  )
}

interface MeasurementItem {
  construct: string
  scale_name: string
  provenance: string | null
  citation: string | null
  source_link: string | null
  usage_note: string | null
}

function measurementItems(p: Protocol): MeasurementItem[] {
  return p.measurement_model.filter(isRecord).map((m) => ({
    construct: str(m.construct) ?? '—',
    scale_name: str(m.scale_name) ?? '—',
    provenance: str(m.provenance),
    citation: str(m.citation),
    source_link: str(m.source_link),
    usage_note: str(m.usage_note),
  }))
}

interface EthicsItem {
  item: string
  detail: string
}

function ethicsItems(p: Protocol): EthicsItem[] {
  return p.ethics_checklist.filter(isRecord).map((e) => ({
    item: str(e.item) ?? '—',
    detail: str(e.detail) ?? '',
  }))
}

function ProtocolCard({ protocol, onChanged }: { protocol: Protocol; onChanged: () => void }) {
  const { pushToast, pushApiError } = useApp()
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [regenOpen, setRegenOpen] = useState(false)
  const [constructs, setConstructs] = useState('')
  const [regenDesign, setRegenDesign] = useState<string>(protocol.design_type)

  async function review(approved: boolean) {
    setBusy(true)
    try {
      await apiPost<Protocol>(`/design/protocols/${protocol.id}/review`, { approved, note })
      pushToast(approved ? 'Protocol approved.' : 'Protocol rejected.')
      onChanged()
    } catch (err) {
      pushApiError(err, 'Could not review protocol')
    } finally {
      setBusy(false)
    }
  }

  async function regenerate() {
    setBusy(true)
    try {
      const list = constructs
        .split(',')
        .map((c) => c.trim())
        .filter(Boolean)
      await apiPost<Protocol>(`/design/protocols/${protocol.id}/regenerate`, {
        constructs: list.length > 0 ? list : null,
        design_type: regenDesign,
        note,
      })
      pushToast('Protocol regenerated — the old version is kept as superseded.')
      setRegenOpen(false)
      onChanged()
    } catch (err) {
      pushApiError(err, 'Could not regenerate protocol')
    } finally {
      setBusy(false)
    }
  }

  const measurements = measurementItems(protocol)
  const ethics = ethicsItems(protocol)
  const checkpointRequired = protocol.approval_checkpoint?.required === true
  const checkpointMessage = str(protocol.approval_checkpoint?.message)
  const regenAllowed = ['pending', 'rejected', 'approved'].includes(protocol.approval_status)

  return (
    <Card>
      <CardBody className="space-y-3">
        <h3 className="text-base font-semibold text-zinc-900 dark:text-zinc-50">{protocol.title}</h3>
        <div className="flex flex-wrap gap-1.5">
          <Badge className={statusClasses(protocol.design_type)}>{protocol.design_type}</Badge>
          <Badge className={statusClasses(protocol.approval_status)}>
            approval: {protocol.approval_status}
          </Badge>
        </div>
        {protocol.researcher_note && (
          <p className="text-sm italic text-zinc-500 dark:text-zinc-400">
            Reviewer note: {protocol.researcher_note}
          </p>
        )}
        <Expander title="Research questions & hypotheses">
          <ul className="space-y-1 text-sm text-zinc-700 dark:text-zinc-300">
            {strList(protocol.research_questions).map((rq, i) => (
              <li key={i}>- {rq}</li>
            ))}
          </ul>
          <ul className="mt-2 space-y-1 text-sm text-zinc-700 dark:text-zinc-300">
            {strList(protocol.hypotheses).map((h, i) => (
              <li key={i}>
                - <em>{h}</em>
              </li>
            ))}
          </ul>
        </Expander>
        <Expander title="Protocol sections">
          {Object.entries(protocol.sections).map(([key, value]) => (
            <div key={key} className="mb-3 last:mb-0">
              <p className="text-sm font-semibold text-zinc-800 dark:text-zinc-200">
                {titleCaseKey(key)}
              </p>
              {Array.isArray(value) ? (
                <ul className="mt-1 space-y-0.5 text-sm text-zinc-700 dark:text-zinc-300">
                  {strList(value).map((item, i) => (
                    <li key={i}>- {item}</li>
                  ))}
                </ul>
              ) : (
                <p className="mt-1 text-sm text-zinc-700 dark:text-zinc-300">
                  {typeof value === 'string' ? value : JSON.stringify(value)}
                </p>
              )}
            </div>
          ))}
        </Expander>
        <Expander title={`Measurement model (${measurements.length})`}>
          {measurements.length === 0 ? (
            <p className="text-sm text-zinc-500">No measurement items.</p>
          ) : (
            <ul className="space-y-3">
              {measurements.map((m, i) => {
                const validated = m.provenance === 'validated'
                return (
                  <li key={i} className="text-sm text-zinc-700 dark:text-zinc-300">
                    <p>
                      <strong>{m.construct}</strong> → {m.scale_name}{' '}
                      {validated ? (
                        <span className="text-emerald-700 dark:text-emerald-400">🟢 validated</span>
                      ) : (
                        <span className="text-amber-700 dark:text-amber-400">
                          🟠 PROPOSED — NOT validated
                        </span>
                      )}
                    </p>
                    {m.citation && (
                      <p className="mt-0.5 text-zinc-500 dark:text-zinc-400">{m.citation}</p>
                    )}
                    {m.source_link && (
                      <a
                        href={m.source_link}
                        target="_blank"
                        rel="noreferrer"
                        className="mt-0.5 inline-block text-teal-600 underline dark:text-teal-400"
                      >
                        🔗 Original scale source
                      </a>
                    )}
                    {!validated && (
                      <Alert tone="warning">
                        {m.usage_note || 'Newly written items — pilot and validate before use.'}
                      </Alert>
                    )}
                    {validated && m.usage_note && (
                      <p className="mt-1 text-zinc-500 dark:text-zinc-400">{m.usage_note}</p>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
        </Expander>
        <Expander title={`Ethics checklist (${ethics.length})`}>
          <ul className="space-y-2">
            {ethics.map((e, i) =>
              e.item.includes('HUMAN APPROVAL') ? (
                <li key={i}>
                  <Alert tone="error">
                    ⛔ <strong>{e.item}</strong> — {e.detail}
                  </Alert>
                </li>
              ) : (
                <li key={i} className="text-sm text-zinc-700 dark:text-zinc-300">
                  ⬜ <strong>{e.item}</strong> — {e.detail}
                </li>
              ),
            )}
          </ul>
        </Expander>
        {checkpointRequired && (
          <Alert tone="warning">🛑 {checkpointMessage || 'Approval checkpoint required.'}</Alert>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Reviewer note">
            <Input
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Why approve or reject?"
              aria-label={`Reviewer note for protocol ${shortId(protocol.id)}`}
            />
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
        {regenAllowed && (
          <div className="rounded-lg border border-zinc-200 dark:border-zinc-800">
            <button
              type="button"
              onClick={() => setRegenOpen((v) => !v)}
              className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm font-medium text-zinc-800 dark:text-zinc-200"
              aria-expanded={regenOpen}
            >
              🔄 Regenerate protocol
              <span aria-hidden className="ml-auto text-zinc-400">
                {regenOpen ? '▾' : '▸'}
              </span>
            </button>
            {regenOpen && (
              <div className="space-y-3 border-t border-zinc-200 px-3 py-3 dark:border-zinc-800">
                <p className="text-sm text-zinc-500 dark:text-zinc-400">
                  Rebuild this protocol without restarting the pipeline. The old version is kept
                  as &apos;superseded&apos; — never deleted.
                </p>
                <Field label="Constructs (comma-separated, optional)">
                  <Input
                    value={constructs}
                    onChange={(e) => setConstructs(e.target.value)}
                    placeholder="Leave blank to re-extract from evidence, e.g. trust, perceived risk, acceptance"
                    aria-label={`Constructs for protocol ${shortId(protocol.id)}`}
                  />
                </Field>
                <Field label="Design type">
                  <Select
                    value={regenDesign}
                    onChange={(e) => setRegenDesign(e.target.value)}
                    aria-label={`Regenerate design type for protocol ${shortId(protocol.id)}`}
                  >
                    {DESIGN_TYPES.map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Button variant="primary" size="sm" loading={busy} onClick={() => void regenerate()}>
                  🔄 Regenerate
                </Button>
              </div>
            )}
          </div>
        )}
      </CardBody>
    </Card>
  )
}

export default function ProtocolsPage() {
  const { projects, projectId, setProjectId, tasks, activeTask, pushToast, pushApiError, refreshTasks } =
    useApp()
  const [protocols, setProtocols] = useState<Protocol[]>([])
  const [loading, setLoading] = useState(false)
  const [advanceTaskId, setAdvanceTaskId] = useState('')
  const [advancing, setAdvancing] = useState(false)

  const loadProtocols = useCallback(async () => {
    if (!projectId) {
      setProtocols([])
      return
    }
    setLoading(true)
    try {
      setProtocols(await apiGet<Protocol[]>('/design/protocols', { project_id: projectId }))
    } catch (err) {
      pushApiError(err, 'Could not load protocols')
    } finally {
      setLoading(false)
    }
  }, [projectId, pushApiError])

  useEffect(() => {
    void loadProtocols()
  }, [loadProtocols])

  const advanceTasks = tasks.filter((t) => ['needs_protocol_approval', 'failed'].includes(t.status))
  const selectedAdvanceTask: Task | undefined =
    advanceTasks.find((t) => t.task_id === advanceTaskId) ?? advanceTasks[0]

  async function advanceToAudit() {
    if (!selectedAdvanceTask) return
    setAdvancing(true)
    try {
      await apiPost(`/supervisor/tasks/${selectedAdvanceTask.task_id}/advance-to-audit`)
      pushToast('Advanced to audit.')
      await refreshTasks()
    } catch (err) {
      pushApiError(err, 'Could not advance to audit')
    } finally {
      setAdvancing(false)
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Protocols & Measurement"
        sub="Protocols are drafts until YOU approve them — nothing moves to data collection without your explicit approval."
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
            <h2 className="mb-3 text-lg font-semibold text-zinc-900 dark:text-zinc-50">Protocols</h2>
            {loading ? (
              <p className="text-sm text-zinc-500">Loading…</p>
            ) : protocols.length === 0 ? (
              <EmptyState
                title="No protocols yet"
                body="Approve gaps in Gaps & Novelty, then advance to design."
              />
            ) : (
              <div className="space-y-3">
                {protocols.map((p) => (
                  <ProtocolCard key={p.id} protocol={p} onChanged={() => void loadProtocols()} />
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
                <p className="text-sm text-zinc-500">No tasks waiting on protocol decisions.</p>
              ) : (
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Task awaiting protocol decisions">
                    <Select
                      value={selectedAdvanceTask?.task_id ?? ''}
                      onChange={(e) => setAdvanceTaskId(e.target.value)}
                      aria-label="Task awaiting protocol decisions"
                    >
                      {advanceTasks.map((t) => (
                        <option key={t.task_id} value={t.task_id}>
                          {t.query.slice(0, 50)}… ({shortId(t.task_id)})
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <div className="flex items-end">
                    <Button
                      variant="primary"
                      loading={advancing}
                      onClick={() => void advanceToAudit()}
                    >
                      🛡️ Advance to audit (Agent 7)
                    </Button>
                  </div>
                </div>
              )}
            </CardBody>
          </Card>
        </>
      )}
    </div>
  )
}
