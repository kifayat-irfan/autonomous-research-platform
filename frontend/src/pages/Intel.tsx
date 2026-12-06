/**
 * Intel — Agent 12 (contract §15).
 * Literature watches and significance alerts. Watches discover;
 * alerts never modify approved plans automatically. Errors stay
 * visible (Round 5h) — no reload after a failed call.
 */
import { useCallback, useEffect, useState } from 'react'
import { apiGet, apiPost } from '../lib/api'
import { useApp } from '../lib/store'
import type { AlertItem, WatchTopic } from '../lib/types'
import { fmtDate, statusClasses } from '../lib/phases'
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

interface RunResponse {
  watch_id: string
  new_papers: number
  alerts: unknown[]
}

export default function IntelPage() {
  const { projects, projectId, setProjectId, pushToast, pushApiError } = useApp()
  const [watches, setWatches] = useState<WatchTopic[]>([])
  const [watchesLoading, setWatchesLoading] = useState(false)
  const [alerts, setAlerts] = useState<AlertItem[]>([])
  const [alertsLoading, setAlertsLoading] = useState(false)
  const [showAck, setShowAck] = useState(false)
  const [runningId, setRunningId] = useState<string | null>(null)
  const [ackId, setAckId] = useState<string | null>(null)

  // New watch form
  const [watchOpen, setWatchOpen] = useState(false)
  const [watchName, setWatchName] = useState('')
  const [watchQuery, setWatchQuery] = useState('')
  const [useS2, setUseS2] = useState(true)
  const [usePubMed, setUsePubMed] = useState(true)
  const [creating, setCreating] = useState(false)

  const loadWatches = useCallback(
    async (pid: string | null) => {
      if (!pid) {
        setWatches([])
        return
      }
      setWatchesLoading(true)
      try {
        const rows = await apiGet<WatchTopic[]>('/intelligence/watches', { project_id: pid })
        setWatches(rows)
      } catch (err) {
        pushApiError(err, 'Could not load watches')
      } finally {
        setWatchesLoading(false)
      }
    },
    [pushApiError],
  )

  const loadAlerts = useCallback(
    async (pid: string | null, acknowledged: boolean) => {
      if (!pid) {
        setAlerts([])
        return
      }
      setAlertsLoading(true)
      try {
        // Contract quirk: unchecked sends acknowledged=false (only
        // unacknowledged); checked sends acknowledged=true (only
        // acknowledged — NOT "all").
        const rows = await apiGet<AlertItem[]>('/intelligence/alerts', {
          project_id: pid,
          acknowledged,
        })
        setAlerts(rows)
      } catch (err) {
        pushApiError(err, 'Could not load alerts')
      } finally {
        setAlertsLoading(false)
      }
    },
    [pushApiError],
  )

  useEffect(() => {
    void loadWatches(projectId)
    void loadAlerts(projectId, showAck)
  }, [projectId, showAck, loadWatches, loadAlerts])

  async function createWatch() {
    if (!projectId) return
    if (!watchName.trim() || !watchQuery.trim()) return
    const sources: string[] = []
    if (useS2) sources.push('semantic_scholar')
    if (usePubMed) sources.push('pubmed')
    if (sources.length === 0) sources.push('semantic_scholar')
    setCreating(true)
    try {
      const watch = await apiPost<WatchTopic>('/intelligence/watches', {
        project_id: projectId,
        name: watchName.trim(),
        query: watchQuery.trim(),
        sources,
      })
      pushToast(`Watch '${watch.name}' created.`)
      setWatchName('')
      setWatchQuery('')
      setWatchOpen(false)
      await loadWatches(projectId)
    } catch (err) {
      pushApiError(err, 'Could not create watch')
    } finally {
      setCreating(false)
    }
  }

  async function runWatch(watch: WatchTopic) {
    setRunningId(watch.id)
    try {
      const res = await apiPost<RunResponse>(`/intelligence/watches/${watch.id}/run`)
      pushToast(`${res.new_papers} new papers, ${res.alerts.length} alerts.`)
      await loadWatches(projectId)
      await loadAlerts(projectId, showAck)
    } catch (err) {
      pushApiError(err, 'Watch run failed')
    } finally {
      setRunningId(null)
    }
  }

  async function acknowledge(alert: AlertItem) {
    setAckId(alert.id)
    try {
      await apiPost<{ alert_id: string; acknowledged: boolean }>(
        `/intelligence/alerts/${alert.id}/acknowledge`,
      )
      pushToast('Alert acknowledged.')
      await loadAlerts(projectId, showAck)
    } catch (err) {
      pushApiError(err, 'Could not acknowledge alert')
    } finally {
      setAckId(null)
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Intel — Agent 12"
        sub="Watches discover; alerts never modify approved plans automatically."
      />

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

          <div>
            <Button variant="secondary" size="sm" onClick={() => setWatchOpen((v) => !v)} aria-expanded={watchOpen}>
              ➕ New watch {watchOpen ? '▾' : '▸'}
            </Button>
            {watchOpen && (
              <div className="mt-3 space-y-3 rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
                <Field label="Watch name" required>
                  <Input value={watchName} onChange={(e) => setWatchName(e.target.value)} placeholder="e.g. Trust in robotaxis" />
                </Field>
                <Field label="Query" required>
                  <Input value={watchQuery} onChange={(e) => setWatchQuery(e.target.value)} placeholder="e.g. human-AI trust autonomous vehicles" />
                </Field>
                <div className="flex flex-wrap gap-6">
                  <label className="flex items-center gap-2 text-sm text-zinc-700 dark:text-zinc-300">
                    <input type="checkbox" checked={useS2} onChange={(e) => setUseS2(e.target.checked)} />
                    Semantic Scholar
                  </label>
                  <label className="flex items-center gap-2 text-sm text-zinc-700 dark:text-zinc-300">
                    <input type="checkbox" checked={usePubMed} onChange={(e) => setUsePubMed(e.target.checked)} />
                    PubMed
                  </label>
                </div>
                <Button
                  variant="primary"
                  onClick={() => void createWatch()}
                  loading={creating}
                  disabled={!watchName.trim() || !watchQuery.trim() || !projectId}
                >
                  Create
                </Button>
              </div>
            )}
          </div>
        </CardBody>
      </Card>

      <div>
        <h2 className="mb-3 text-lg font-semibold text-zinc-900 dark:text-zinc-50">Watches</h2>
        {watchesLoading ? (
          <p className="text-sm text-zinc-500">Loading watches…</p>
        ) : watches.length === 0 ? (
          <EmptyState title="No watches yet" body="Create a watch to track new papers on a query." />
        ) : (
          <div className="space-y-3">
            {watches.map((w) => (
              <Card key={w.id}>
                <CardBody>
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold text-zinc-900 dark:text-zinc-50">
                        {w.name} · <code className="rounded bg-zinc-100 px-1 text-xs dark:bg-zinc-800">{w.query}</code>
                      </p>
                      <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
                        last run: {w.last_run ? fmtDate(w.last_run) : 'never'} · sources:{' '}
                        {(w.sources as string[]).join(', ')}
                      </p>
                    </div>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => void runWatch(w)}
                      loading={runningId === w.id}
                    >
                      ▶ Run
                    </Button>
                  </div>
                </CardBody>
              </Card>
            ))}
          </div>
        )}
      </div>

      <div>
        <h2 className="mb-3 text-lg font-semibold text-zinc-900 dark:text-zinc-50">Alerts</h2>
        <label className="mb-3 flex items-center gap-2 text-sm text-zinc-700 dark:text-zinc-300">
          <input type="checkbox" checked={showAck} onChange={(e) => setShowAck(e.target.checked)} />
          Show acknowledged
        </label>
        {alertsLoading ? (
          <p className="text-sm text-zinc-500">Loading alerts…</p>
        ) : alerts.length === 0 ? (
          <Alert tone="info">No alerts.</Alert>
        ) : (
          <div className="space-y-3">
            {alerts.map((a) => (
              <Card key={a.id}>
                <CardHeader
                  title={
                    <span>
                      {a.alert_type === 'novelty_challenge' ? '🚨' : '📰'} {a.title} ·{' '}
                      <Badge className={statusClasses(a.alert_type)}>{a.alert_type}</Badge>
                    </span>
                  }
                />
                <CardBody className="space-y-2">
                  <p className="text-sm text-zinc-500 dark:text-zinc-400">
                    relevance {a.relevance_score ?? '—'}
                  </p>
                  {a.reason && <p className="text-sm text-zinc-600 dark:text-zinc-300">{a.reason}</p>}
                  <div className="flex flex-wrap items-center gap-2">
                    {a.source_link && (
                      <a href={a.source_link} target="_blank" rel="noreferrer">
                        <Button variant="secondary" size="sm">🔗 Source</Button>
                      </a>
                    )}
                    {!a.acknowledged && (
                      <Button
                        variant="success"
                        size="sm"
                        onClick={() => void acknowledge(a)}
                        loading={ackId === a.id}
                      >
                        ✔ Acknowledge
                      </Button>
                    )}
                  </div>
                </CardBody>
              </Card>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
