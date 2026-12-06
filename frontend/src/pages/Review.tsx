/**
 * Review — Agent 10, Systematic Review (contract §13).
 * PRISMA 2020-aligned: logged searches, staged screening, documented
 * effect conversions, RoB, meta-analysis.
 */
import { useCallback, useEffect, useState } from 'react'
import { apiGet, apiPost } from '../lib/api'
import { useApp } from '../lib/store'
import type { ReviewProject } from '../lib/types'
import { fmtDate, statusClasses } from '../lib/phases'
import {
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
  Textarea,
} from '../components/ui'

type Dict = Record<string, unknown>

function asDict(v: unknown): Dict {
  return v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Dict) : {}
}
function asStr(v: unknown): string {
  return typeof v === 'string' ? v : v == null ? '' : String(v)
}
function asNum(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}
function asArr(v: unknown): unknown[] {
  return Array.isArray(v) ? v : []
}

function Expander({
  title,
  children,
  defaultOpen = false,
}: {
  title: string
  children: React.ReactNode
  defaultOpen?: boolean
}) {
  const [open, setOpen] = useState(defaultOpen)
  return (
    <Card>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full items-center gap-2 px-5 py-3 text-left"
      >
        <span className="font-medium text-zinc-900 dark:text-zinc-50">{title}</span>
        <span aria-hidden className="ml-auto text-zinc-400">{open ? '▾' : '▸'}</span>
      </button>
      {open && <CardBody className="border-t border-zinc-200 dark:border-zinc-800">{children}</CardBody>}
    </Card>
  )
}

export default function ReviewPage() {
  const { projectId, projects, setProjectId, pushToast, pushApiError } = useApp()
  const [reviews, setReviews] = useState<ReviewProject[]>([])
  const [reviewId, setReviewId] = useState('')
  const [review, setReview] = useState<ReviewProject | null>(null)
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)

  // New review form
  const [newOpen, setNewOpen] = useState(false)
  const [newTitle, setNewTitle] = useState('')
  const [picoPop, setPicoPop] = useState('')
  const [picoInt, setPicoInt] = useState('')
  const [picoCmp, setPicoCmp] = useState('')
  const [picoOut, setPicoOut] = useState('')
  const [incl, setIncl] = useState('')
  const [excl, setExcl] = useState('')

  // Search form
  const [srcSource, setSrcSource] = useState('')
  const [srcQuery, setSrcQuery] = useState('')
  const [srcHits, setSrcHits] = useState('0')
  // Screening form
  const [scrTitle, setScrTitle] = useState('')
  const [scrStage, setScrStage] = useState('title_abstract')
  const [scrDecision, setScrDecision] = useState('include')
  const [scrReason, setScrReason] = useState('')
  // Effects form
  const [effType, setEffType] = useState('d')
  const [effValue, setEffValue] = useState('')
  const [effSe, setEffSe] = useState('')
  const [effOutcome, setEffOutcome] = useState('')
  // RoB form
  const [robPaper, setRobPaper] = useState('')
  const [robDomains, setRobDomains] = useState<Record<string, string>>({
    randomization: 'low',
    deviations: 'low',
    missing_data: 'low',
    measurement: 'low',
    reporting: 'low',
  })

  const loadReviews = useCallback(async () => {
    if (!projectId) {
      setReviews([])
      setReviewId('')
      setReview(null)
      return
    }
    try {
      const rows = await apiGet<ReviewProject[]>('/reviews', { project_id: projectId })
      setReviews(rows)
    } catch (err) {
      pushApiError(err, 'Could not load reviews')
    }
  }, [projectId, pushApiError])

  useEffect(() => {
    void loadReviews()
  }, [loadReviews])

  const loadReview = useCallback(
    async (id: string) => {
      if (!id) {
        setReview(null)
        return
      }
      setLoading(true)
      try {
        const r = await apiGet<ReviewProject>(`/reviews/${id}`)
        setReview(r)
      } catch (err) {
        pushApiError(err, 'Could not load review')
      } finally {
        setLoading(false)
      }
    },
    [pushApiError],
  )

  useEffect(() => {
    void loadReview(reviewId)
  }, [reviewId, loadReview])

  function lines(s: string): string[] {
    return s.split('\n').map((l) => l.trim()).filter(Boolean)
  }

  async function createReview() {
    if (!projectId || newTitle.trim().length < 3) return
    setBusy('create')
    try {
      const r = await apiPost<ReviewProject>('/reviews', {
        project_id: projectId,
        title: newTitle.trim(),
        pico: {
          population: picoPop,
          intervention: picoInt,
          comparison: picoCmp,
          outcome: picoOut,
        },
        inclusion_criteria: lines(incl),
        exclusion_criteria: lines(excl),
      })
      pushToast('Review created.')
      setNewTitle('')
      setPicoPop('')
      setPicoInt('')
      setPicoCmp('')
      setPicoOut('')
      setIncl('')
      setExcl('')
      setNewOpen(false)
      await loadReviews()
      setReviewId(r.id)
    } catch (err) {
      pushApiError(err, 'Could not create review')
    } finally {
      setBusy(null)
    }
  }

  async function logSearch() {
    if (!review || !srcSource.trim() || !srcQuery.trim()) return
    setBusy('search')
    try {
      const r = await apiPost<ReviewProject>(
        `/reviews/${review.id}/searches`,
        undefined,
        { source: srcSource.trim(), query: srcQuery.trim(), hits: Number(srcHits) || 0 },
      )
      setReview(r)
      setSrcSource('')
      setSrcQuery('')
      setSrcHits('0')
      pushToast('Search logged.')
    } catch (err) {
      pushApiError(err, 'Could not log search')
    } finally {
      setBusy(null)
    }
  }

  async function recordScreening() {
    if (!review || !scrTitle.trim()) return
    setBusy('screen')
    try {
      const r = await apiPost<ReviewProject>(
        `/reviews/${review.id}/screening`,
        undefined,
        {
          title: scrTitle.trim(),
          decision: scrDecision,
          reason: scrReason,
          stage: scrStage,
        },
      )
      setReview(r)
      setScrTitle('')
      setScrReason('')
      pushToast('Screening recorded.')
    } catch (err) {
      pushApiError(err, 'Could not record screening')
    } finally {
      setBusy(null)
    }
  }

  async function computePrisma() {
    if (!review) return
    setBusy('prisma')
    try {
      await apiPost<Record<string, unknown>>(`/reviews/${review.id}/prisma`)
      pushToast('PRISMA computed.')
      await loadReview(review.id)
    } catch (err) {
      pushApiError(err, 'Could not compute PRISMA')
    } finally {
      setBusy(null)
    }
  }

  async function extractEffect() {
    if (!review || effValue.trim() === '') return
    setBusy('effect')
    try {
      const params: Record<string, string | number> = {
        paper_id: 'manual',
        effect_type: effType,
        value: Number(effValue),
        outcome: effOutcome,
      }
      const se = Number(effSe)
      if (effSe.trim() !== '' && Number.isFinite(se) && se !== 0) params.se = se
      const r = await apiPost<ReviewProject>(`/reviews/${review.id}/effects`, undefined, params)
      setReview(r)
      setEffValue('')
      setEffSe('')
      setEffOutcome('')
      pushToast('Effect extracted.')
    } catch (err) {
      pushApiError(err, 'Could not extract effect')
    } finally {
      setBusy(null)
    }
  }

  async function assessRob() {
    if (!review || !robPaper.trim()) return
    setBusy('rob')
    try {
      const r = await apiPost<ReviewProject>(`/reviews/${review.id}/rob`, {
        paper_id: robPaper.trim(),
        domains: robDomains,
      })
      setReview(r)
      setRobPaper('')
      pushToast('Risk of bias assessed.')
    } catch (err) {
      pushApiError(err, 'Could not assess risk of bias')
    } finally {
      setBusy(null)
    }
  }

  async function runMeta() {
    if (!review) return
    setBusy('meta')
    try {
      await apiPost<Record<string, unknown>>(`/reviews/${review.id}/meta`)
      pushToast('Meta-analysis complete.')
      await loadReview(review.id)
    } catch (err) {
      pushApiError(err, 'Could not run meta-analysis')
    } finally {
      setBusy(null)
    }
  }

  const searchLog = asArr(review?.search_log)
  const screening = asArr(review?.screening)
  const extractions = asArr(review?.extractions)
  const rob = asArr(review?.rob)
  const prisma = asDict(review?.prisma)
  const meta = review?.meta_results ? asDict(review.meta_results) : null
  const randomEffects = asDict(meta?.random_effects)
  const heterogeneity = asDict(meta?.heterogeneity)
  const studies = asArr(meta?.studies)
  const pico = asDict(review?.pico)

  return (
    <div className="space-y-6">
      <PageHeader
        title="Review — Agent 10"
        sub="PRISMA 2020-aligned: logged searches, staged screening, documented effect conversions, RoB, meta-analysis."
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
        <EmptyState title="Select a project" body="Pick a project above to run a systematic review." />
      ) : (
        <>
          <div>
            <Button variant="secondary" size="sm" onClick={() => setNewOpen((v) => !v)} aria-expanded={newOpen}>
              ➕ New review project
            </Button>
            {newOpen && (
              <Card className="mt-3">
                <CardBody className="space-y-3">
                  <Field label="Review title" required>
                    <Input value={newTitle} onChange={(e) => setNewTitle(e.target.value)} placeholder="e.g. Human-AI trust in autonomous vehicles" />
                  </Field>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Field label="PICO: Population">
                      <Input value={picoPop} onChange={(e) => setPicoPop(e.target.value)} />
                    </Field>
                    <Field label="PICO: Intervention">
                      <Input value={picoInt} onChange={(e) => setPicoInt(e.target.value)} />
                    </Field>
                    <Field label="PICO: Comparison">
                      <Input value={picoCmp} onChange={(e) => setPicoCmp(e.target.value)} />
                    </Field>
                    <Field label="PICO: Outcome">
                      <Input value={picoOut} onChange={(e) => setPicoOut(e.target.value)} />
                    </Field>
                  </div>
                  <Field label="Inclusion criteria (one per line)">
                    <Textarea value={incl} onChange={(e) => setIncl(e.target.value)} rows={3} />
                  </Field>
                  <Field label="Exclusion criteria (one per line)">
                    <Textarea value={excl} onChange={(e) => setExcl(e.target.value)} rows={3} />
                  </Field>
                  <Button variant="primary" onClick={createReview} loading={busy === 'create'} disabled={newTitle.trim().length < 3}>
                    Create
                  </Button>
                </CardBody>
              </Card>
            )}
          </div>

          {reviews.length === 0 ? (
            <EmptyState title="No review projects yet" body="Create one above." />
          ) : (
            <>
              <Field label="Review">
                <Select value={reviewId} onChange={(e) => setReviewId(e.target.value)}>
                  <option value="">— Select a review —</option>
                  {reviews.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.title.slice(0, 60)}
                    </option>
                  ))}
                </Select>
              </Field>

              {loading && <p className="text-sm text-zinc-500">Loading…</p>}

              {review && (
                <div className="space-y-4">
                  <Card>
                    <CardHeader title={review.title} sub={`Created ${fmtDate(review.created_at)}`} />
                    <CardBody>
                      <p className="text-sm text-zinc-600 dark:text-zinc-300">
                        PICO — Population: {asStr(pico.population) || '—'} · Intervention:{' '}
                        {asStr(pico.intervention) || '—'} · Comparison:{' '}
                        {asStr(pico.comparison) || '—'} · Outcome: {asStr(pico.outcome) || '—'}
                      </p>
                      <p className="mt-1 text-sm text-zinc-500">
                        Inclusion: {asArr(review.inclusion_criteria).map(asStr).join('; ') || '—'}
                      </p>
                      <p className="text-sm text-zinc-500">
                        Exclusion: {asArr(review.exclusion_criteria).map(asStr).join('; ') || '—'}
                      </p>
                    </CardBody>
                  </Card>

                  <Expander title={`🔎 Search log (${searchLog.length})`}>
                    <div className="space-y-3">
                      <div className="grid gap-3 sm:grid-cols-3">
                        <Field label="Source">
                          <Input value={srcSource} onChange={(e) => setSrcSource(e.target.value)} placeholder="e.g. Semantic Scholar" />
                        </Field>
                        <Field label="Exact query">
                          <Input value={srcQuery} onChange={(e) => setSrcQuery(e.target.value)} />
                        </Field>
                        <Field label="Hits">
                          <Input type="number" min={0} step={1} value={srcHits} onChange={(e) => setSrcHits(e.target.value)} />
                        </Field>
                      </div>
                      <Button
                        variant="primary"
                        size="sm"
                        onClick={logSearch}
                        loading={busy === 'search'}
                        disabled={!srcSource.trim() || !srcQuery.trim()}
                      >
                        Log search
                      </Button>
                      <ul className="space-y-1 text-sm">
                        {searchLog.length === 0 ? (
                          <li className="text-zinc-400">No searches logged yet.</li>
                        ) : (
                          searchLog.map((s, i) => {
                            const d = asDict(s)
                            return (
                              <li key={i} className="text-zinc-700 dark:text-zinc-300">
                                <code>{asStr(d.date)}</code> · <strong>{asStr(d.source)}</strong> ·{' '}
                                {asStr(d.query)} → {asNum(d.hits) ?? asStr(d.hits)} hits
                              </li>
                            )
                          })
                        )}
                      </ul>
                    </div>
                  </Expander>

                  <Expander title={`🧪 Screening (${screening.length})`}>
                    <div className="space-y-3">
                      <Field label="Record title">
                        <Input value={scrTitle} onChange={(e) => setScrTitle(e.target.value)} />
                      </Field>
                      <div className="grid gap-3 sm:grid-cols-3">
                        <Field label="Stage">
                          <Select value={scrStage} onChange={(e) => setScrStage(e.target.value)}>
                            <option value="title_abstract">title_abstract</option>
                            <option value="full_text">full_text</option>
                          </Select>
                        </Field>
                        <Field label="Decision">
                          <Select value={scrDecision} onChange={(e) => setScrDecision(e.target.value)}>
                            <option value="include">include</option>
                            <option value="exclude">exclude</option>
                            <option value="maybe">maybe</option>
                          </Select>
                        </Field>
                        <Field label="Reason (required if excluded)">
                          <Input value={scrReason} onChange={(e) => setScrReason(e.target.value)} />
                        </Field>
                      </div>
                      <Button
                        variant="primary"
                        size="sm"
                        onClick={recordScreening}
                        loading={busy === 'screen'}
                        disabled={!scrTitle.trim()}
                      >
                        Record
                      </Button>
                      <ul className="space-y-1 text-sm">
                        {screening.length === 0 ? (
                          <li className="text-zinc-400">Nothing screened yet.</li>
                        ) : (
                          screening.slice(-10).map((s, i) => {
                            const d = asDict(s)
                            const decision = asStr(d.decision)
                            return (
                              <li key={i} className="text-zinc-700 dark:text-zinc-300">
                                <Badge className={statusClasses(decision)}>{decision}</Badge>{' '}
                                · {asStr(d.stage)} · {asStr(d.title).slice(0, 70)}
                                {asStr(d.reason) && <em> — {asStr(d.reason)}</em>}
                              </li>
                            )
                          })
                        )}
                      </ul>
                    </div>
                  </Expander>

                  <Expander title="📊 PRISMA flow">
                    <div className="space-y-3">
                      <Button variant="primary" size="sm" onClick={computePrisma} loading={busy === 'prisma'}>
                        Compute PRISMA
                      </Button>
                      {Object.keys(prisma).length > 0 && (
                        <JsonView
                          data={{
                            identification: prisma.identification,
                            screening: prisma.screening,
                            eligibility: prisma.eligibility,
                            included: prisma.included,
                          }}
                        />
                      )}
                    </div>
                  </Expander>

                  <Expander title={`📈 Effects (${extractions.length})`}>
                    <div className="space-y-3">
                      <div className="grid gap-3 sm:grid-cols-4">
                        <Field label="Type">
                          <Select value={effType} onChange={(e) => setEffType(e.target.value)}>
                            <option value="d">d</option>
                            <option value="r">r</option>
                            <option value="or">or</option>
                            <option value="logor">logor</option>
                          </Select>
                        </Field>
                        <Field label="Value">
                          <Input type="number" step="0.0001" value={effValue} onChange={(e) => setEffValue(e.target.value)} />
                        </Field>
                        <Field label="SE (optional)">
                          <Input type="number" step="0.0001" value={effSe} onChange={(e) => setEffSe(e.target.value)} />
                        </Field>
                        <Field label="Outcome label">
                          <Input value={effOutcome} onChange={(e) => setEffOutcome(e.target.value)} />
                        </Field>
                      </div>
                      <Button
                        variant="primary"
                        size="sm"
                        onClick={extractEffect}
                        loading={busy === 'effect'}
                        disabled={effValue.trim() === ''}
                      >
                        Extract
                      </Button>
                      <ul className="space-y-1 text-sm">
                        {extractions.length === 0 ? (
                          <li className="text-zinc-400">No effects extracted yet.</li>
                        ) : (
                          extractions.map((x, i) => {
                            const d = asDict(x)
                            const orig = asDict(d.original)
                            const std = asDict(d.standardized)
                            const stdVal = asNum(std.value)
                            return (
                              <li key={i} className="text-zinc-700 dark:text-zinc-300">
                                {asStr(d.outcome)}: {asStr(orig.type)}={asStr(orig.value)} →{' '}
                                {asStr(std.type)}={stdVal === null ? '—' : stdVal.toFixed(3)}
                                {asNum(std.se) !== null && <> (SE {asNum(std.se)})</>}
                                {asStr(std.conversion_formula) && <> · {asStr(std.conversion_formula)}</>}
                              </li>
                            )
                          })
                        )}
                      </ul>
                    </div>
                  </Expander>

                  <Expander title={`⚖️ Risk of Bias (${rob.length})`}>
                    <div className="space-y-3">
                      <Field label="Paper label">
                        <Input value={robPaper} onChange={(e) => setRobPaper(e.target.value)} placeholder="e.g. Smith 2024" />
                      </Field>
                      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                        {['randomization', 'deviations', 'missing_data', 'measurement', 'reporting'].map(
                          (domain) => (
                            <Field key={domain} label={domain.replace(/_/g, ' ')}>
                              <Select
                                value={robDomains[domain] ?? 'low'}
                                onChange={(e) =>
                                  setRobDomains((p) => ({ ...p, [domain]: e.target.value }))
                                }
                              >
                                <option value="low">low</option>
                                <option value="some_concerns">some_concerns</option>
                                <option value="high">high</option>
                              </Select>
                            </Field>
                          ),
                        )}
                      </div>
                      <Button
                        variant="primary"
                        size="sm"
                        onClick={assessRob}
                        loading={busy === 'rob'}
                        disabled={!robPaper.trim()}
                      >
                        Assess
                      </Button>
                      <ul className="space-y-1 text-sm">
                        {rob.length === 0 ? (
                          <li className="text-zinc-400">No RoB assessments yet.</li>
                        ) : (
                          rob.map((r, i) => {
                            const d = asDict(r)
                            const domains = asDict(d.domains)
                            return (
                              <li key={i} className="text-zinc-700 dark:text-zinc-300">
                                {asStr(d.paper_id)}: overall <strong>{asStr(d.overall)}</strong>{' '}
                                ·{' '}
                                {Object.entries(domains)
                                  .map(([k, v]) => `${k}=${asStr(v)}`)
                                  .join(', ')}
                              </li>
                            )
                          })
                        )}
                      </ul>
                    </div>
                  </Expander>

                  <Expander title="🧮 Meta-analysis">
                    <div className="space-y-3">
                      <Button variant="primary" size="sm" onClick={runMeta} loading={busy === 'meta'}>
                        Run meta-analysis
                      </Button>
                      {meta ? (
                        <>
                          <p className="text-sm">
                            Pooled (random):{' '}
                            <strong>
                              {asNum(randomEffects.pooled) ?? '—'}
                            </strong>
                          </p>
                          <p className="text-sm text-zinc-500">
                            95% CI {Array.isArray(randomEffects.ci95) ? (randomEffects.ci95 as unknown[]).join(' – ') : '—'}
                            {' '}· I² = {asNum(heterogeneity.I2) ?? '—'}
                          </p>
                          <ul className="space-y-1 text-sm">
                            {studies.map((s, i) => {
                              const d = asDict(s)
                              return (
                                <li key={i} className="text-zinc-700 dark:text-zinc-300">
                                  {asStr(d.paper_id)}: g={asNum(d.yi) ?? '—'} (SE{' '}
                                  {asNum(d.sei) ?? '—'}) · {asNum(d.weight_pct) ?? '—'}%
                                  {asStr(d.source_link) && (
                                    <>
                                      {' '}
                                      (
                                      <a
                                        href={asStr(d.source_link)}
                                        target="_blank"
                                        rel="noreferrer"
                                        className="text-teal-600 underline dark:text-teal-400"
                                      >
                                        source
                                      </a>
                                      )
                                    </>
                                  )}
                                </li>
                              )
                            })}
                          </ul>
                        </>
                      ) : (
                        <p className="text-sm text-zinc-400">No meta-analysis results yet.</p>
                      )}
                    </div>
                  </Expander>
                </div>
              )}
            </>
          )}
        </>
      )}
    </div>
  )
}
