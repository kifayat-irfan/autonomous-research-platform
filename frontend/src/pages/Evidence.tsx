/**
 * Evidence Explorer — Agent 2 (contract §6).
 * Pick a paper, parse its PDF, extract a structured study extract,
 * and review / verify the saved evidence items. Errors stay visible
 * (Round 5h) — no reload after a failed call.
 */
import { useCallback, useEffect, useState } from 'react'
import { apiGet, apiPost, backendFileUrl } from '../lib/api'
import { useApp } from '../lib/store'
import type { Evidence, Paper } from '../lib/types'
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

/** A source-anchored passage from the extract response (§6). */
interface ExtractPassage {
  text?: string | null
  paragraph_quote?: string | null
  page_number?: number | null
  source_doi_or_url?: string | null
  source_pointer?: string | null
}

interface ExtractFinding {
  claim_text: string
  page_number?: number | null
  source_doi_or_url?: string | null
  source_pointer?: string | null
}

interface ExtractResponse {
  paper_id: string
  query: string
  objective?: ExtractPassage | null
  methodology?: ExtractPassage | null
  sample_size?: string | null
  key_findings: ExtractFinding[]
  direct_quote?: ExtractPassage | null
  extraction_method?: string | null
  verification_state?: string | null
  note?: string | null
}

interface ParseResponse {
  paper_id: string
  pages: number
  passages_indexed: number
  skipped_pages: number
  status: string
}

/**
 * evidence_url (§0.2): first http(s) source_url / source_doi_or_url /
 * source_pointer, else the paper's own backend PDF with a #page= fragment.
 */
function evidenceUrl(
  item: {
    source_url?: string | null
    source_doi_or_url?: string | null
    source_pointer?: string | null
    page_number?: number | null
  },
  paperId: string,
): string | null {
  for (const v of [item.source_url, item.source_doi_or_url, item.source_pointer]) {
    if (v && (v.startsWith('http://') || v.startsWith('https://'))) return v
  }
  const page = item.page_number ?? null
  return `${backendFileUrl(`/discovery/papers/${paperId}/pdf`)}${page != null ? `#page=${page}` : ''}`
}

function PassageBlock({
  label,
  icon,
  passage,
  paperId,
  asQuote = false,
}: {
  label: string
  icon: string
  passage: ExtractPassage
  paperId: string
  asQuote?: boolean
}) {
  const url = evidenceUrl(passage, paperId)
  const text = passage.text ?? passage.paragraph_quote ?? ''
  return (
    <div>
      <p className="text-sm font-semibold text-zinc-800 dark:text-zinc-200">
        {icon} {label}
        {passage.page_number != null && <> (p. {passage.page_number})</>}
        {url && (
          <>
            {' — '}
            <a href={url} target="_blank" rel="noreferrer" className="text-teal-600 underline dark:text-teal-400">
              source
            </a>
          </>
        )}
      </p>
      {asQuote ? (
        <blockquote className="mt-1 border-l-4 border-teal-500 pl-3 text-sm italic text-zinc-600 dark:text-zinc-300">
          {text.slice(0, 800)}
        </blockquote>
      ) : (
        <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-300">{text}</p>
      )}
    </div>
  )
}

export default function EvidencePage() {
  const { pushToast, pushApiError } = useApp()
  const [papers, setPapers] = useState<Paper[]>([])
  const [papersLoading, setPapersLoading] = useState(true)
  const [paperId, setPaperId] = useState<string | null>(null)
  const [question, setQuestion] = useState('')
  const [topK, setTopK] = useState(5)
  const [extracting, setExtracting] = useState(false)
  const [parsing, setParsing] = useState(false)
  const [lastExtract, setLastExtract] = useState<ExtractResponse | null>(null)
  const [evidence, setEvidence] = useState<Evidence[]>([])
  const [evidenceLoading, setEvidenceLoading] = useState(false)
  const [verifyingAll, setVerifyingAll] = useState(false)
  const [verifyingId, setVerifyingId] = useState<string | null>(null)

  const paper = papers.find((p) => p.id === paperId) ?? null

  const loadEvidence = useCallback(
    async (pid: string) => {
      setEvidenceLoading(true)
      try {
        const rows = await apiGet<Evidence[]>('/extraction/evidence', { paper_id: pid, limit: 50 })
        setEvidence(rows)
      } catch (err) {
        pushApiError(err, 'Could not load saved evidence')
      } finally {
        setEvidenceLoading(false)
      }
    },
    [pushApiError],
  )

  useEffect(() => {
    let cancelled = false
    apiGet<Paper[]>('/papers', { limit: 200 })
      .then((rows) => {
        if (cancelled) return
        setPapers(rows)
        if (rows.length > 0) setPaperId(rows[0].id)
      })
      .catch((err: unknown) => {
        if (!cancelled) pushApiError(err, 'Could not load papers')
      })
      .finally(() => {
        if (!cancelled) setPapersLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [pushApiError])

  useEffect(() => {
    if (!paperId) return
    setLastExtract(null)
    void loadEvidence(paperId)
  }, [paperId, loadEvidence])

  function updatePaperStatus(status: string) {
    setPapers((prev) => prev.map((p) => (p.id === paperId ? { ...p, status } : p)))
  }

  async function parsePdf() {
    if (!paper) return
    setParsing(true)
    try {
      const res = await apiPost<ParseResponse>(`/extraction/papers/${paper.id}/parse`)
      pushToast(`Indexed ${res.passages_indexed} passages from ${res.pages} pages.`)
      updatePaperStatus(res.status || 'full_text_parsed')
    } catch (err) {
      pushApiError(err, 'PDF parse failed')
    } finally {
      setParsing(false)
    }
  }

  async function extract() {
    if (!paper || !question.trim()) return
    setExtracting(true)
    try {
      const res = await apiPost<ExtractResponse>(`/extraction/papers/${paper.id}/extract`, {
        query: question.trim(),
        project_id: paper.project_id ?? null,
        top_k: topK,
      })
      setLastExtract(res)
    } catch (err) {
      pushApiError(err, 'Evidence extraction failed')
    } finally {
      setExtracting(false)
    }
  }

  async function verifyAll() {
    if (!paper) return
    setVerifyingAll(true)
    try {
      const res = await apiPost<{ updated: number; state: string }>('/extraction/evidence/bulk-verify', undefined, {
        paper_id: paper.id,
        state: 'verified',
        only_state: 'unverified',
      })
      pushToast(`Marked ${res.updated} verified.`)
      await loadEvidence(paper.id)
    } catch (err) {
      pushApiError(err, 'Bulk verify failed')
    } finally {
      setVerifyingAll(false)
    }
  }

  async function verifyOne(item: Evidence) {
    setVerifyingId(item.id)
    try {
      await apiPost<Evidence>(`/extraction/evidence/${item.id}/verify`, undefined, { state: 'verified' })
      pushToast('Marked verified.')
      setEvidence((prev) =>
        prev.map((e) => (e.id === item.id ? { ...e, verification_state: 'verified' } : e)),
      )
    } catch (err) {
      pushApiError(err, 'Could not mark verified')
    } finally {
      setVerifyingId(null)
    }
  }

  const verifiedCount = evidence.filter((e) => e.verification_state === 'verified').length
  const unverifiedCount = evidence.filter((e) => e.verification_state === 'unverified').length

  return (
    <div className="space-y-6">
      <PageHeader title="Evidence — Agent 2" sub="Parse PDFs and extract source-anchored evidence." />

      {papersLoading ? (
        <p className="text-sm text-zinc-500">Loading papers…</p>
      ) : papers.length === 0 ? (
        <EmptyState title="No papers yet" body="Run a discovery search first." />
      ) : (
        <>
          <Card>
            <CardBody className="space-y-4">
              <Field label="Paper">
                <Select
                  value={paperId ?? ''}
                  onChange={(e) => setPaperId(e.target.value || null)}
                >
                  {papers.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.title.slice(0, 70)} ({p.status})
                    </option>
                  ))}
                </Select>
              </Field>
              {paper?.source_link && (
                <p className="text-sm">
                  <strong>Source:</strong>{' '}
                  <a href={paper.source_link} target="_blank" rel="noreferrer" className="text-teal-600 underline dark:text-teal-400">
                    {paper.source_link}
                  </a>
                </p>
              )}

              {paper?.status === 'pdf_acquired' && (
                <Button variant="primary" onClick={() => void parsePdf()} loading={parsing}>
                  📖 Parse PDF &amp; index passages
                </Button>
              )}
              {paper?.status === 'needs_pdf_upload' && (
                <Alert tone="warning">No PDF yet — upload one in the Discovery tab.</Alert>
              )}
              {paper?.status === 'metadata_only' && (
                <Alert tone="warning">Only metadata available for this paper.</Alert>
              )}

              {paper?.status === 'full_text_parsed' && (
                <div className="space-y-3 border-t border-zinc-200 pt-4 dark:border-zinc-800">
                  <Field label="Evidence question">
                    <Input
                      value={question}
                      onChange={(e) => setQuestion(e.target.value)}
                      placeholder="e.g. What sample sizes were used?"
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') void extract()
                      }}
                    />
                  </Field>
                  <Field label={`Top findings: ${topK}`}>
                    <input
                      type="range"
                      min={1}
                      max={10}
                      value={topK}
                      onChange={(e) => setTopK(Number(e.target.value))}
                      className="w-full accent-teal-600"
                      aria-label="Top findings"
                    />
                  </Field>
                  <Button variant="primary" onClick={() => void extract()} loading={extracting} disabled={!question.trim()}>
                    ⚗️ Extract evidence
                  </Button>
                </div>
              )}
            </CardBody>
          </Card>

          {lastExtract && lastExtract.key_findings.length > 0 && paper && (
            <Card>
              <CardHeader title="Structured study extract" />
              <CardBody className="space-y-4">
                {lastExtract.objective && (
                  <PassageBlock label="Objective" icon="🎯" passage={lastExtract.objective} paperId={paper.id} />
                )}
                {lastExtract.methodology && (
                  <PassageBlock label="Methodology" icon="🔬" passage={lastExtract.methodology} paperId={paper.id} />
                )}
                {lastExtract.sample_size && (
                  <p className="text-sm">
                    <strong>👥 Sample size:</strong> <code className="rounded bg-zinc-100 px-1 text-xs dark:bg-zinc-800">{lastExtract.sample_size}</code>
                  </p>
                )}
                <div>
                  <h4 className="text-sm font-semibold text-zinc-800 dark:text-zinc-200">📌 Key findings</h4>
                  <div className="mt-2 space-y-2">
                    {lastExtract.key_findings.map((f, i) => {
                      const url = evidenceUrl(f, paper.id)
                      return (
                        <Card key={`${f.claim_text.slice(0, 40)}-${i}`}>
                          <CardBody>
                            <p className="text-sm text-zinc-700 dark:text-zinc-200">{f.claim_text}</p>
                            <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
                              p. <strong>{f.page_number ?? '?'}</strong>
                              {url && (
                                <>
                                  {' · '}
                                  <a href={url} target="_blank" rel="noreferrer" className="text-teal-600 underline dark:text-teal-400">
                                    🔗 evidence link
                                  </a>
                                </>
                              )}
                            </p>
                          </CardBody>
                        </Card>
                      )
                    })}
                  </div>
                </div>
                {lastExtract.direct_quote && (
                  <PassageBlock
                    label="Direct quote"
                    icon="💬"
                    passage={lastExtract.direct_quote}
                    paperId={paper.id}
                    asQuote
                  />
                )}
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  method: <code>{lastExtract.extraction_method ?? '—'}</code> · state:{' '}
                  {lastExtract.verification_state && (
                    <Badge className={statusClasses(lastExtract.verification_state)}>
                      {lastExtract.verification_state}
                    </Badge>
                  )}{' '}
                  · abstract-only entries are never treated as full-text evidence
                </p>
              </CardBody>
            </Card>
          )}
          {lastExtract && lastExtract.key_findings.length === 0 && (
            <Alert tone="info">
              No findings extracted.{' '}
              {lastExtract.note ?? 'Try a different question, or parse the PDF first.'}
            </Alert>
          )}

          <div>
            <h2 className="mb-3 text-lg font-semibold text-zinc-900 dark:text-zinc-50">Saved evidence</h2>
            {evidenceLoading ? (
              <p className="text-sm text-zinc-500">Loading evidence…</p>
            ) : evidence.length === 0 ? (
              <EmptyState title="No saved evidence yet" body="Extract evidence from the parsed PDF above." />
            ) : (
              <div className="space-y-3">
                <p className="text-sm text-zinc-600 dark:text-zinc-300">
                  ✅ {verifiedCount} verified · ⏳ {unverifiedCount} unverified · {evidence.length} total
                </p>
                {unverifiedCount > 0 && (
                  <Button variant="success" size="sm" onClick={() => void verifyAll()} loading={verifyingAll}>
                    ✔ Verify all {unverifiedCount} unverified
                  </Button>
                )}
                {evidence.map((e) => {
                  const url = evidenceUrl(e, e.paper_id)
                  return (
                    <Card key={e.id}>
                      <CardBody className="space-y-2">
                        <p className="text-sm font-medium text-zinc-800 dark:text-zinc-100">{e.claim_text}</p>
                        <p className="text-sm text-zinc-500 dark:text-zinc-400">
                          p. <strong>{e.page_number ?? '?'}</strong> ·{' '}
                          <Badge className={statusClasses(e.verification_state)}>{e.verification_state}</Badge>
                          {e.method && (
                            <>
                              {' · method: '}
                              <em>{e.method.slice(0, 80)}</em>
                            </>
                          )}
                        </p>
                        {e.paragraph_quote && (
                          <blockquote className="border-l-4 border-zinc-300 pl-3 text-sm italic text-zinc-600 dark:border-zinc-700 dark:text-zinc-300">
                            {e.paragraph_quote.slice(0, 500)}
                          </blockquote>
                        )}
                        <div className="flex flex-wrap items-center gap-2">
                          {url && (
                            <a href={url} target="_blank" rel="noreferrer">
                              <Button variant="secondary" size="sm">📄 Open source PDF</Button>
                            </a>
                          )}
                          {e.verification_state !== 'verified' && (
                            <Button
                              variant="success"
                              size="sm"
                              onClick={() => void verifyOne(e)}
                              loading={verifyingId === e.id}
                            >
                              ✔ Mark verified
                            </Button>
                          )}
                        </div>
                        <p className="text-xs text-zinc-400">evidence {shortId(e.id)}</p>
                      </CardBody>
                    </Card>
                  )
                })}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  )
}
