/**
 * Discovery page — Agent 1 (contract §5).
 * Search Semantic Scholar / PubMed, try OA PDF downloads, manual PDF
 * uploads, bulk paper upload with metadata pre-fill, and the project
 * paper bank. Errors stay visible (Round 5h) — no reload after a
 * failed call.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { apiDelete, apiGet, apiPost, apiPostForm } from '../lib/api'
import { useApp } from '../lib/store'
import type { DiscoveryResult, Paper } from '../lib/types'
import { statusClasses } from '../lib/phases'
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  ConfirmDialog,
  EmptyState,
  Field,
  Input,
  PageHeader,
  Select,
} from '../components/ui'

function str(v: unknown): string {
  return typeof v === 'string' ? v : ''
}

function num(v: unknown): number | null {
  return typeof v === 'number' ? v : null
}

function pdfBasename(path: string | null | undefined): string {
  if (!path) return ''
  const parts = path.split('/')
  return parts[parts.length - 1] ?? ''
}

function PaperCard({
  paper,
  onChanged,
}: {
  paper: Paper
  onChanged: (p: Paper) => void
}) {
  const { pushToast, pushApiError } = useApp()
  const [downloading, setDownloading] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [abstractOpen, setAbstractOpen] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)

  async function tryOaDownload() {
    setDownloading(true)
    try {
      const updated = await apiPost<Paper>(`/discovery/papers/${paper.id}/download`)
      pushToast(`Status → ${updated.status}`)
      onChanged(updated)
    } catch (err) {
      pushApiError(err, 'OA download failed')
    } finally {
      setDownloading(false)
    }
  }

  async function uploadPdf(file: File) {
    setUploading(true)
    try {
      const updated = await apiPostForm<Paper>(`/discovery/papers/${paper.id}/upload-pdf`, {}, 'file', file)
      pushToast('PDF uploaded and linked.')
      onChanged(updated)
    } catch (err) {
      pushApiError(err, 'PDF upload failed')
    } finally {
      setUploading(false)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  const authors = (paper.authors ?? []).join(', ')
  const year = paper.pub_year ?? 'n/a'

  return (
    <Card>
      <CardBody className="space-y-2">
        <h3 className="text-base font-semibold text-zinc-900 dark:text-zinc-50">
          {paper.source_link ? (
            <a href={paper.source_link} target="_blank" rel="noreferrer" className="text-teal-700 underline dark:text-teal-400">
              {paper.title}
            </a>
          ) : (
            paper.title
          )}
        </h3>
        <p className="text-sm text-zinc-500 dark:text-zinc-400">
          {authors}
          {authors ? ' — ' : ''}
          {paper.journal ?? ''}
          {paper.journal ? ' ' : ''}({year})
        </p>
        <p className="flex flex-wrap items-center gap-2 text-sm">
          <Badge className={statusClasses(paper.status)}>{paper.status}</Badge>
          <span className="text-zinc-500 dark:text-zinc-400">
            source: <code className="rounded bg-zinc-100 px-1 text-xs dark:bg-zinc-800">{paper.source_api ?? '—'}</code>
          </span>
          {paper.oa_url ? (
            <span className="text-emerald-700 dark:text-emerald-400">🟢 OA PDF found</span>
          ) : (
            <span className="text-zinc-500 dark:text-zinc-400">⚪ no OA link</span>
          )}
          {paper.doi && (
            <span className="text-zinc-500 dark:text-zinc-400">
              · DOI: <code className="rounded bg-zinc-100 px-1 text-xs dark:bg-zinc-800">{paper.doi}</code>
            </span>
          )}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          {paper.source_link && (
            <a href={paper.source_link} target="_blank" rel="noreferrer">
              <Button variant="secondary" size="sm">🔗 Open source</Button>
            </a>
          )}
          {paper.abstract && (
            <Button variant="ghost" size="sm" onClick={() => setAbstractOpen((v) => !v)} aria-expanded={abstractOpen}>
              Abstract {abstractOpen ? '▾' : '▸'}
            </Button>
          )}
        </div>
        {abstractOpen && paper.abstract && (
          <p className="text-sm text-zinc-600 dark:text-zinc-300">{paper.abstract}</p>
        )}
        <div className="grid gap-3 border-t border-zinc-200 pt-3 dark:border-zinc-800 sm:grid-cols-2">
          <div>
            {paper.pdf_path ? (
              <p className="text-sm text-emerald-700 dark:text-emerald-400">
                ✅ PDF ready: <code className="rounded bg-zinc-100 px-1 text-xs dark:bg-zinc-800">{pdfBasename(paper.pdf_path)}</code>
              </p>
            ) : (
              <Button variant="secondary" size="sm" onClick={tryOaDownload} loading={downloading}>
                ⬇ Try OA download
              </Button>
            )}
          </div>
          <div>
            <Field label="Manual PDF upload">
              <input
                ref={fileRef}
                type="file"
                accept="application/pdf,.pdf"
                aria-label={`Manual PDF upload for ${paper.title}`}
                disabled={uploading}
                onChange={(e) => {
                  const f = e.target.files?.[0]
                  if (f) void uploadPdf(f)
                }}
                className="w-full text-sm text-zinc-600 dark:text-zinc-300"
              />
            </Field>
          </div>
        </div>
      </CardBody>
    </Card>
  )
}

interface BulkRow {
  key: string
  file: File
  title: string
  authors: string
  journal: string
  year: string
  doi: string
  note: string
}

export default function DiscoveryPage() {
  const { projects, projectId, setProjectId, pushToast, pushApiError } = useApp()

  // Search form
  const [query, setQuery] = useState('')
  const [useS2, setUseS2] = useState(true)
  const [usePubMed, setUsePubMed] = useState(true)
  const [limit, setLimit] = useState(10)
  const [attachProjectId, setAttachProjectId] = useState<string | null>(null)
  const [downloadPdfs, setDownloadPdfs] = useState(true)
  const [searching, setSearching] = useState(false)
  const [lastSearch, setLastSearch] = useState<DiscoveryResult | null>(null)

  // Project papers (bound to the store's selected project, like Audit/Intel)
  const [papers, setPapers] = useState<Paper[]>([])
  const [bankLoading, setBankLoading] = useState(false)

  // Bulk upload
  const [bulkOpen, setBulkOpen] = useState(false)
  const [bulkRows, setBulkRows] = useState<BulkRow[]>([])
  const [bulkBusy, setBulkBusy] = useState(false)
  const [formVersion, setFormVersion] = useState(0)
  const seenFilesRef = useRef(new Set<string>())

  // Deletes
  const [deleteTarget, setDeleteTarget] = useState<Paper | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [deleteAllOpen, setDeleteAllOpen] = useState(false)
  const [deleteAllUnderstood, setDeleteAllUnderstood] = useState(false)
  const [deletingAll, setDeletingAll] = useState(false)

  const loadBank = useCallback(
    async (pid: string | null) => {
      setBankLoading(true)
      try {
        const rows = await apiGet<Paper[]>('/discovery/papers', pid ? { project_id: pid } : undefined)
        setPapers(rows)
      } catch (err) {
        pushApiError(err, 'Could not load project papers')
      } finally {
        setBankLoading(false)
      }
    },
    [pushApiError],
  )

  useEffect(() => {
    void loadBank(projectId)
  }, [projectId, loadBank])

  function updatePaper(updated: Paper) {
    setPapers((prev) => prev.map((p) => (p.id === updated.id ? updated : p)))
    setLastSearch((prev) =>
      prev ? { ...prev, papers: prev.papers.map((p) => (p.id === updated.id ? updated : p)) } : prev,
    )
  }

  async function search() {
    if (query.trim().length < 2) {
      pushToast('Enter a research query (at least 2 characters).')
      return
    }
    const sources: string[] = []
    if (useS2) sources.push('semantic_scholar')
    if (usePubMed) sources.push('pubmed')
    setSearching(true)
    try {
      const res = await apiPost<DiscoveryResult>('/discovery/search', {
        query: query.trim(),
        limit,
        sources,
        project_id: attachProjectId,
        download_pdfs: downloadPdfs,
      })
      setLastSearch(res)
      pushToast(`Found ${res.count} unique papers (${res.need_upload} need PDF upload).`)
      if (attachProjectId) void loadBank(attachProjectId)
    } catch (err) {
      pushApiError(err, 'Search failed')
    } finally {
      setSearching(false)
    }
  }

  async function handleBulkFiles(files: FileList | null) {
    if (!files || files.length === 0) return
    if (!projectId) return
    setBulkBusy(true)
    try {
      for (const file of Array.from(files)) {
        const key = `${file.name}|${file.size}|${formVersion}`
        if (seenFilesRef.current.has(key)) continue
        seenFilesRef.current.add(key)
        try {
          const meta = await apiPostForm<Record<string, unknown>>(
            '/discovery/papers/extract-metadata',
            {},
            'file',
            file,
          )
          const year = num(meta.year)
          setBulkRows((prev) => [
            ...prev,
            {
              key,
              file,
              title: str(meta.title),
              authors: str(meta.authors),
              journal: str(meta.journal),
              year: year != null ? String(year) : '',
              doi: str(meta.doi),
              note: '',
            },
          ])
        } catch (err) {
          pushApiError(err, `Could not read metadata for ${file.name}`)
        }
      }
    } finally {
      setBulkBusy(false)
    }
  }

  function setBulkRow(key: string, patch: Partial<BulkRow>) {
    setBulkRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)))
  }

  async function addAllBulk() {
    if (!projectId) return
    const rows = bulkRows.filter((r) => r.title.trim())
    if (rows.length === 0) {
      pushToast('Nothing to add — fill in at least one paper title.')
      return
    }
    setBulkBusy(true)
    let ok = 0
    try {
      for (const row of rows) {
        const fields: Record<string, string> = {
          project_id: projectId,
          title: row.title.trim(),
          authors: row.authors,
          journal: row.journal,
          doi: row.doi,
        }
        if (/^\d+$/.test(row.year.trim())) fields.year = row.year.trim()
        try {
          await apiPostForm<Paper>('/discovery/papers/manual', fields, 'file', row.file)
          ok += 1
        } catch (err) {
          pushApiError(err, `Could not add "${row.title}"`)
          setBulkRow(row.key, { note: 'Failed to add — see error above.' })
        }
      }
      pushToast(`Added ${ok}/${rows.length} papers — form cleared for the next batch.`)
      setBulkRows([])
      seenFilesRef.current.clear()
      setFormVersion((v) => v + 1)
      void loadBank(projectId)
    } finally {
      setBulkBusy(false)
    }
  }

  async function deletePaper() {
    if (!deleteTarget) return
    setDeleting(true)
    try {
      await apiDelete<{ deleted: string }>(`/discovery/papers/${deleteTarget.id}`)
      pushToast('Paper deleted.')
      setPapers((prev) => prev.filter((p) => p.id !== deleteTarget.id))
      setLastSearch((prev) =>
        prev ? { ...prev, papers: prev.papers.filter((p) => p.id !== deleteTarget.id) } : prev,
      )
      setDeleteTarget(null)
    } catch (err) {
      pushApiError(err, 'Could not delete paper')
    } finally {
      setDeleting(false)
    }
  }

  async function deleteAllPapers() {
    if (!projectId || !deleteAllUnderstood) return
    setDeletingAll(true)
    try {
      const res = await apiDelete<{ deleted: number; project_id: string }>('/discovery/papers', {
        project_id: projectId,
      })
      pushToast(`Deleted ${res.deleted} papers.`)
      setPapers([])
      setDeleteAllOpen(false)
      setDeleteAllUnderstood(false)
    } catch (err) {
      pushApiError(err, 'Could not delete papers')
    } finally {
      setDeletingAll(false)
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader title="Discovery — Agent 1" sub="Find papers from Semantic Scholar and PubMed." />

      <Card>
        <CardHeader title="Search papers" />
        <CardBody className="space-y-4">
          <Field label="Research query" required>
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="e.g. human-AI trust in autonomous vehicles"
              onKeyDown={(e) => {
                if (e.key === 'Enter') void search()
              }}
            />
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
          <Field label={`Max papers per source: ${limit}`}>
            <input
              type="range"
              min={1}
              max={30}
              value={limit}
              onChange={(e) => setLimit(Number(e.target.value))}
              className="w-full accent-teal-600"
              aria-label="Max papers per source"
            />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Attach to project">
              <Select
                value={attachProjectId ?? ''}
                onChange={(e) => setAttachProjectId(e.target.value || null)}
              >
                <option value="">(none)</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>
            </Field>
            <label className="flex items-end gap-2 pb-2 text-sm text-zinc-700 dark:text-zinc-300">
              <input
                type="checkbox"
                checked={downloadPdfs}
                onChange={(e) => setDownloadPdfs(e.target.checked)}
              />
              Attempt legal open-access PDF download
            </label>
          </div>
          <Button variant="primary" onClick={() => void search()} loading={searching}>
            🔎 Search
          </Button>
        </CardBody>
      </Card>

      {lastSearch && (
        <div className="space-y-3">
          <Alert tone="success">
            Found <strong>{lastSearch.count}</strong> unique papers ({lastSearch.need_upload} need PDF
            upload).
          </Alert>
          {lastSearch.papers.length === 0 ? (
            <EmptyState title="No papers found" body="Try a different query or source." />
          ) : (
            lastSearch.papers.map((p) => (
              <PaperCard key={p.id} paper={p} onChanged={updatePaper} />
            ))
          )}
        </div>
      )}

      <div>
        <h2 className="mb-3 text-lg font-semibold text-zinc-900 dark:text-zinc-50">📚 Project papers</h2>
        <Card>
          <CardBody className="space-y-4">
            <Field label="Show papers for project">
              <Select
                value={projectId ?? ''}
                onChange={(e) => setProjectId(e.target.value || null)}
              >
                <option value="">(none)</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>
            </Field>

            <div>
              <Button variant="secondary" size="sm" onClick={() => setBulkOpen((v) => !v)} aria-expanded={bulkOpen}>
                ➕ Add your own papers (e.g. client&apos;s publications) — bulk upload {bulkOpen ? '▾' : '▸'}
              </Button>
              {bulkOpen && (
                <div className="mt-3 space-y-3 rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
                  {!projectId ? (
                    <Alert tone="warning">Select a project first.</Alert>
                  ) : (
                    <>
                      <Field
                        label="PDF files — details auto-fill on upload (edit in the table below)"
                        hint="Each file's metadata is extracted automatically."
                      >
                        <input
                          key={formVersion}
                          type="file"
                          accept="application/pdf,.pdf"
                          multiple
                          aria-label="Bulk PDF files"
                          disabled={bulkBusy}
                          onChange={(e) => {
                            void handleBulkFiles(e.target.files)
                            e.target.value = ''
                          }}
                          className="w-full text-sm text-zinc-600 dark:text-zinc-300"
                        />
                      </Field>
                      {bulkBusy && <p className="text-sm text-zinc-500">Extracting metadata…</p>}
                      {bulkRows.length > 0 && (
                        <>
                          <p className="text-sm text-zinc-500 dark:text-zinc-400">
                            Review/edit the extracted details, then add them all.
                          </p>
                          <div className="overflow-x-auto">
                            <table className="w-full min-w-[640px] text-sm">
                              <thead>
                                <tr className="border-b border-zinc-200 text-left dark:border-zinc-800">
                                  <th className="px-2 py-1 font-medium">File</th>
                                  <th className="px-2 py-1 font-medium">Title</th>
                                  <th className="px-2 py-1 font-medium">Authors</th>
                                  <th className="px-2 py-1 font-medium">Journal</th>
                                  <th className="px-2 py-1 font-medium">Year</th>
                                  <th className="px-2 py-1 font-medium">DOI</th>
                                </tr>
                              </thead>
                              <tbody>
                                {bulkRows.map((row) => (
                                  <tr key={row.key} className="border-b border-zinc-100 dark:border-zinc-800/60">
                                    <td className="px-2 py-1 text-zinc-500">{row.file.name}</td>
                                    <td className="px-2 py-1">
                                      <Input
                                        value={row.title}
                                        onChange={(e) => setBulkRow(row.key, { title: e.target.value })}
                                        aria-label={`Title for ${row.file.name}`}
                                      />
                                    </td>
                                    <td className="px-2 py-1">
                                      <Input
                                        value={row.authors}
                                        onChange={(e) => setBulkRow(row.key, { authors: e.target.value })}
                                        aria-label={`Authors for ${row.file.name}`}
                                      />
                                    </td>
                                    <td className="px-2 py-1">
                                      <Input
                                        value={row.journal}
                                        onChange={(e) => setBulkRow(row.key, { journal: e.target.value })}
                                        aria-label={`Journal for ${row.file.name}`}
                                      />
                                    </td>
                                    <td className="px-2 py-1">
                                      <Input
                                        value={row.year}
                                        onChange={(e) => setBulkRow(row.key, { year: e.target.value })}
                                        aria-label={`Year for ${row.file.name}`}
                                        className="w-20"
                                      />
                                    </td>
                                    <td className="px-2 py-1">
                                      <Input
                                        value={row.doi}
                                        onChange={(e) => setBulkRow(row.key, { doi: e.target.value })}
                                        aria-label={`DOI for ${row.file.name}`}
                                      />
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                          {bulkRows.some((r) => r.note) && (
                            <p className="text-sm text-rose-600">
                              {bulkRows.filter((r) => r.note).map((r) => r.note).join(' ')}
                            </p>
                          )}
                          <Button variant="primary" onClick={() => void addAllBulk()} loading={bulkBusy}>
                            Add all {bulkRows.length} papers
                          </Button>
                        </>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>

            {bankLoading ? (
              <p className="text-sm text-zinc-500">Loading papers…</p>
            ) : papers.length === 0 ? (
              <EmptyState
                title="No papers in this project yet"
                body="Run a search above or a supervised task from the Tasks tab."
              />
            ) : (
              <div className="space-y-3">
                {papers.map((p) => (
                  <div key={p.id} className="relative">
                    <PaperCard paper={p} onChanged={updatePaper} />
                    <div className="absolute right-4 top-4">
                      <Button
                        variant="danger"
                        size="sm"
                        onClick={() => setDeleteTarget(p)}
                        aria-label={`Delete ${p.title}`}
                        title="Delete this paper"
                      >
                        🗑
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {papers.length > 0 && projectId && (
              <div>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => setDeleteAllOpen((v) => !v)}
                  aria-expanded={deleteAllOpen}
                >
                  🗑 Delete papers ({papers.length} in this project) {deleteAllOpen ? '▾' : '▸'}
                </Button>
                {deleteAllOpen && (
                  <div className="mt-3 space-y-3 rounded-lg border border-rose-200 bg-rose-50 p-4 dark:border-rose-800 dark:bg-rose-950/40">
                    <Alert tone="warning">
                      This permanently deletes the papers, their PDFs and their evidence items. This
                      cannot be undone.
                    </Alert>
                    <label className="flex items-center gap-2 text-sm text-zinc-700 dark:text-zinc-300">
                      <input
                        type="checkbox"
                        checked={deleteAllUnderstood}
                        onChange={(e) => setDeleteAllUnderstood(e.target.checked)}
                      />
                      Yes, I understand — delete them all
                    </label>
                    <Button
                      variant="danger"
                      onClick={() => void deleteAllPapers()}
                      loading={deletingAll}
                      disabled={!deleteAllUnderstood || !projectId}
                    >
                      Delete all project papers
                    </Button>
                  </div>
                )}
              </div>
            )}
          </CardBody>
        </Card>
      </div>

      <ConfirmDialog
        open={deleteTarget !== null}
        title="Delete this paper?"
        body={
          <p>
            This permanently deletes “{deleteTarget?.title}”, its PDF and its evidence items. This
            cannot be undone.
          </p>
        }
        confirmLabel="Delete paper"
        onConfirm={() => void deletePaper()}
        onCancel={() => setDeleteTarget(null)}
        loading={deleting}
      />
    </div>
  )
}
