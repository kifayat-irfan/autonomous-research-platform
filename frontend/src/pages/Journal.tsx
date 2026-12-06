/**
 * Journal — Agent 11 (contract §14).
 * Scope matching is date-stamped — always verify on the official journal
 * page before submitting. This system never submits.
 *
 * NOTE: the Streamlit UI saved reviewer responses with POST, but the
 * backend only defines PATCH /journals/responses/{id} (405 on POST) —
 * this page uses PATCH.
 */
import { useCallback, useEffect, useState } from 'react'
import { apiGet, apiPatch, apiPost } from '../lib/api'
import { useApp } from '../lib/store'
import type { JournalMatch, ReviewerResponse } from '../lib/types'
import { statusClasses } from '../lib/phases'
import {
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
  Textarea,
} from '../components/ui'

const RESPONSE_STATUSES = ['pending', 'addressed', 'rebutted', 'wont_fix']

function asStr(v: unknown): string {
  return typeof v === 'string' ? v : v == null ? '' : String(v)
}

function reqValue(req: Record<string, unknown>, key: string): string {
  const v = req[key]
  if (Array.isArray(v)) return v.map(asStr).filter(Boolean).join(', ')
  return asStr(v) || '—'
}

function MatchCard({ match }: { match: JournalMatch }) {
  const req = match.requirements ?? {}
  const score = typeof match.match_score === 'number' ? match.match_score : null
  return (
    <Card>
      <CardBody className="space-y-2">
        <p className="text-zinc-900 dark:text-zinc-50">
          <strong>{match.journal_name}</strong>
          {' — match '}
          {score === null ? '—' : `${Math.round(score * 100)}%`}
        </p>
        {match.scope_summary && (
          <p className="text-sm text-zinc-600 dark:text-zinc-300">{match.scope_summary}</p>
        )}
        <p className="text-sm text-zinc-500 dark:text-zinc-400">
          Types: {reqValue(req, 'article_types')} · Limit: {reqValue(req, 'word_limit')} · Data:{' '}
          {reqValue(req, 'data_policy')}
        </p>
        <p className="text-sm text-zinc-500 dark:text-zinc-400">
          APC: {match.apc_info ?? '—'} (checked {match.checked_date ?? '—'})
        </p>
        {match.source_link && (
          <a
            href={match.source_link}
            target="_blank"
            rel="noreferrer"
            className="inline-flex h-8 items-center rounded-lg border border-zinc-300 bg-white px-3 text-xs font-medium text-zinc-800 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
          >
            🔗 Official journal page
          </a>
        )}
      </CardBody>
    </Card>
  )
}

function ResponseRow({
  row,
  onSaved,
}: {
  row: ReviewerResponse
  onSaved: () => void
}) {
  const { pushToast, pushApiError } = useApp()
  const [response, setResponse] = useState(row.response ?? '')
  const [change, setChange] = useState(row.manuscript_change ?? '')
  const [status, setStatus] = useState(
    RESPONSE_STATUSES.includes(row.status) ? row.status : 'pending',
  )
  const [saving, setSaving] = useState(false)

  async function save() {
    setSaving(true)
    try {
      // PATCH — the backend defines no POST route for this update (405).
      await apiPatch<ReviewerResponse>(`/journals/responses/${row.id}`, {
        response,
        manuscript_change: change,
        status,
      })
      pushToast('Response saved.')
      onSaved()
    } catch (err) {
      pushApiError(err, 'Could not save response')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Card>
      <CardBody className="space-y-3">
        <p className="flex flex-wrap items-center gap-2">
          <strong className="text-zinc-900 dark:text-zinc-50">{row.reviewer || 'Reviewer'}</strong>
          <Badge className={statusClasses(row.status)}>{row.status}</Badge>
        </p>
        <blockquote className="border-l-4 border-zinc-200 pl-3 text-sm italic text-zinc-600 dark:border-zinc-700 dark:text-zinc-300">
          {row.comment}
        </blockquote>
        <Field label="Your response">
          <Textarea value={response} onChange={(e) => setResponse(e.target.value)} rows={3} />
        </Field>
        <Field label="Manuscript change">
          <Textarea value={change} onChange={(e) => setChange(e.target.value)} rows={3} />
        </Field>
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Status">
            <Select value={status} onChange={(e) => setStatus(e.target.value)}>
              {RESPONSE_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </Select>
          </Field>
          <Button variant="primary" size="sm" onClick={save} loading={saving}>
            💾 Save
          </Button>
        </div>
      </CardBody>
    </Card>
  )
}

interface QueuedComment {
  reviewer: string | null
  comment: string
}

export default function JournalPage() {
  const { projectId, projects, setProjectId, pushToast, pushApiError } = useApp()
  const [keywords, setKeywords] = useState('')
  const [matches, setMatches] = useState<JournalMatch[]>([])
  const [matching, setMatching] = useState(false)
  const [responses, setResponses] = useState<ReviewerResponse[]>([])
  const [queue, setQueue] = useState<QueuedComment[]>([])
  const [commentReviewer, setCommentReviewer] = useState('')
  const [commentText, setCommentText] = useState('')
  const [building, setBuilding] = useState(false)

  const loadData = useCallback(async () => {
    if (!projectId) {
      setMatches([])
      setResponses([])
      return
    }
    try {
      const [ms, rs] = await Promise.all([
        apiGet<JournalMatch[]>('/journals/matches', { project_id: projectId }),
        apiGet<ReviewerResponse[]>('/journals/responses', { project_id: projectId }),
      ])
      setMatches(ms)
      setResponses(rs)
    } catch (err) {
      pushApiError(err, 'Could not load journal data')
    }
  }, [projectId, pushApiError])

  useEffect(() => {
    void loadData()
  }, [loadData])

  async function matchJournals() {
    if (!projectId || !keywords.trim()) return
    setMatching(true)
    try {
      const kws = keywords.split(',').map((k) => k.trim()).filter(Boolean)
      await apiPost<JournalMatch[]>('/journals/match', {
        project_id: projectId,
        keywords: kws,
        top_n: 5,
      })
      pushToast('Journal matching complete.')
      await loadData()
    } catch (err) {
      pushApiError(err, 'Could not match journals')
    } finally {
      setMatching(false)
    }
  }

  function addComment() {
    if (!commentText.trim()) return
    setQueue((prev) => [
      ...prev,
      { reviewer: commentReviewer.trim() || null, comment: commentText.trim() },
    ])
    setCommentText('')
    setCommentReviewer('')
  }

  async function buildMatrix() {
    if (!projectId || queue.length === 0) return
    setBuilding(true)
    try {
      await apiPost<ReviewerResponse[]>('/journals/responses', {
        project_id: projectId,
        comments: queue,
      })
      setQueue([])
      pushToast('Response matrix built.')
      await loadData()
    } catch (err) {
      pushApiError(err, 'Could not build response matrix')
    } finally {
      setBuilding(false)
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Journal — Agent 11"
        sub="Scope matching is date-stamped — always verify on the official journal page before submitting. This system never submits."
      />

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

      {!projectId ? (
        <EmptyState title="Select a project" body="Pick a project above to match journals." />
      ) : (
        <>
          <Card>
            <CardHeader title="Match journals" />
            <CardBody className="space-y-3">
              <Field label="Manuscript keywords (comma-separated)">
                <Input
                  value={keywords}
                  onChange={(e) => setKeywords(e.target.value)}
                  placeholder="e.g. trust, autonomous vehicles, human-AI interaction"
                />
              </Field>
              <Button
                variant="primary"
                onClick={matchJournals}
                loading={matching}
                disabled={!keywords.trim()}
              >
                🎯 Match journals
              </Button>
            </CardBody>
          </Card>

          <div>
            <h2 className="mb-3 text-lg font-semibold text-zinc-900 dark:text-zinc-50">
              Journal matches
            </h2>
            {matches.length === 0 ? (
              <EmptyState
                title="No journal matches yet"
                body="Enter keywords above and match journals."
              />
            ) : (
              <div className="space-y-3">
                {matches.map((m) => (
                  <MatchCard key={m.id} match={m} />
                ))}
              </div>
            )}
          </div>

          <Card>
            <CardHeader title="Reviewer response matrix" />
            <CardBody className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-3">
                <Field label="Reviewer (e.g. Reviewer 1)">
                  <Input value={commentReviewer} onChange={(e) => setCommentReviewer(e.target.value)} />
                </Field>
                <div className="sm:col-span-2">
                  <Field label="Comment">
                    <Textarea value={commentText} onChange={(e) => setCommentText(e.target.value)} rows={2} />
                  </Field>
                </div>
              </div>
              <Button variant="secondary" size="sm" onClick={addComment} disabled={!commentText.trim()}>
                Add comment
              </Button>
              {queue.length > 0 && (
                <div className="space-y-2">
                  <p className="text-sm text-zinc-600 dark:text-zinc-300">
                    {queue.length} comment(s) queued.
                  </p>
                  <ul className="space-y-1 text-sm text-zinc-600 dark:text-zinc-300">
                    {queue.map((c, i) => (
                      <li key={i}>
                        <strong>{c.reviewer || 'Reviewer'}:</strong> {c.comment}
                      </li>
                    ))}
                  </ul>
                  <Button variant="primary" size="sm" onClick={buildMatrix} loading={building}>
                    Build response matrix
                  </Button>
                </div>
              )}
            </CardBody>
          </Card>

          <div>
            <h2 className="mb-3 text-lg font-semibold text-zinc-900 dark:text-zinc-50">
              Reviewer responses
            </h2>
            {responses.length === 0 ? (
              <EmptyState title="No reviewer responses yet" body="Queue comments above and build the response matrix." />
            ) : (
              <div className="space-y-3">
                {responses.map((r) => (
                  <ResponseRow key={r.id} row={r} onSaved={() => void loadData()} />
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  )
}
