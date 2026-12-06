/**
 * Style Profile panel (contract §12) — rendered inside the Writing page.
 *
 * Round 5k (landed 2026-12-06, commit f02a49f): the profile auto-updates
 * when papers are added and when manuscripts are approved, with version
 * history. This panel reads the dedicated endpoint
 * GET /writing/style-profile/{project_id} →
 * {profile, version, trigger, updated_at, n_papers,
 *  n_approved_manuscripts, n_texts, history: [{version, trigger,
 *  created_at, avg_sentence_length_words, passive/hedging/first-person
 *  per 1000w, favored_connectors, n_papers, n_approved_manuscripts,
 *  n_texts}]} (newest-first history), and offers a manual rebuild via
 * POST /writing/style-profile/{project_id}/rebuild.
 *
 * It also keeps the Streamlit build flow: paste texts / upload .txt files →
 * POST /writing/style-profile → save as a project decision.
 *
 * Profile keys come from `app/agents/agent6_writing.py::build_style_profile`:
 * n_texts, avg_sentence_length_words, avg_paragraph_length_sentences,
 * avg_word_length_chars, passive_constructions_per_1000w,
 * hedging_per_1000w, first_person_per_1000w, favored_connectors, method.
 * Rendering is defensive: missing keys show "—".
 */
import { useCallback, useEffect, useState } from 'react'
import { apiGet, apiPost } from '../lib/api'
import { useApp } from '../lib/store'
import { fmtDate } from '../lib/phases'
import {
  Alert,
  Button,
  Card,
  CardBody,
  CardHeader,
  Field,
  Input,
  JsonView,
  Textarea,
} from '../components/ui'

export type StyleProfile = Record<string, unknown>

/** One versioned profile snapshot, newest first (Round 5k). */
interface StyleProfileVersion {
  version: number | null
  trigger: string | null
  created_at: string | null
  avg_sentence_length_words: unknown
  passive_constructions_per_1000w: unknown
  hedging_per_1000w: unknown
  first_person_per_1000w: unknown
  favored_connectors: unknown
  n_papers: unknown
  n_approved_manuscripts: unknown
  n_texts: unknown
}

/** GET /writing/style-profile/{project_id} response (Round 5k). */
interface StyleProfileResponse {
  project_id: string
  profile: StyleProfile | null
  version: number | null
  trigger: string | null
  updated_at: string | null
  n_papers: number | null
  n_approved_manuscripts: number | null
  n_texts: number | null
  history: StyleProfileVersion[]
}

function asNumber(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}

function asString(v: unknown): string | null {
  return typeof v === 'string' ? v : null
}

function num(v: unknown): string {
  const n = asNumber(v)
  return n === null ? '—' : String(n)
}

function connectors(v: unknown): [string, number][] {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return []
  return Object.entries(v as Record<string, unknown>)
    .filter(([, n]) => typeof n === 'number')
    .map(([k, n]) => [k, n as number] as [string, number])
    .sort((a, b) => b[1] - a[1])
}

function Metric({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-lg border border-zinc-200 px-3 py-2 dark:border-zinc-800">
      <div className="text-2xl font-bold text-zinc-900 dark:text-zinc-50">{value}</div>
      <div className="text-xs font-medium text-zinc-600 dark:text-zinc-300">{label}</div>
      {hint && <div className="text-xs text-zinc-400">{hint}</div>}
    </div>
  )
}

export default function StyleProfilePanel({
  projectId,
  onProfileChange,
}: {
  projectId: string | null
  onProfileChange?: (profile: StyleProfile | null) => void
}) {
  const { pushToast, pushApiError } = useApp()
  const [profile, setProfile] = useState<StyleProfile | null>(null)
  const [version, setVersion] = useState<number | null>(null)
  const [trigger, setTrigger] = useState<string | null>(null)
  const [updatedAt, setUpdatedAt] = useState<string | null>(null)
  const [nPapers, setNPapers] = useState<number | null>(null)
  const [nApproved, setNApproved] = useState<number | null>(null)
  const [nTexts, setNTexts] = useState<number | null>(null)
  const [history, setHistory] = useState<StyleProfileVersion[]>([])
  const [loading, setLoading] = useState(false)
  const [rebuilding, setRebuilding] = useState(false)

  // Build flow state
  const [paste, setPaste] = useState('')
  const [txtFiles, setTxtFiles] = useState<File[]>([])
  const [pdfNames, setPdfNames] = useState<string[]>([])
  const [building, setBuilding] = useState(false)
  const [buildWarning, setBuildWarning] = useState<string | null>(null)

  const setProfileAndNotify = useCallback(
    (p: StyleProfile | null) => {
      setProfile(p)
      onProfileChange?.(p)
    },
    [onProfileChange],
  )

  const applyResponse = useCallback(
    (res: StyleProfileResponse | null) => {
      setProfileAndNotify(
        res?.profile !== null &&
          typeof res?.profile === 'object' &&
          !Array.isArray(res?.profile)
          ? (res.profile as StyleProfile)
          : null,
      )
      setVersion(typeof res?.version === 'number' ? res.version : null)
      setTrigger(typeof res?.trigger === 'string' ? res.trigger : null)
      setUpdatedAt(typeof res?.updated_at === 'string' ? res.updated_at : null)
      setNPapers(typeof res?.n_papers === 'number' ? res.n_papers : null)
      setNApproved(
        typeof res?.n_approved_manuscripts === 'number' ? res.n_approved_manuscripts : null,
      )
      setNTexts(typeof res?.n_texts === 'number' ? res.n_texts : null)
      setHistory(Array.isArray(res?.history) ? res.history : [])
    },
    [setProfileAndNotify],
  )

  const loadProfile = useCallback(async () => {
    if (!projectId) {
      applyResponse(null)
      return
    }
    setLoading(true)
    try {
      const res = await apiGet<StyleProfileResponse>(`/writing/style-profile/${projectId}`)
      applyResponse(res)
    } catch (err) {
      pushApiError(err, 'Could not load style profile')
    } finally {
      setLoading(false)
    }
  }, [projectId, pushApiError, applyResponse])

  useEffect(() => {
    void loadProfile()
  }, [loadProfile])

  function onFilesPicked(files: FileList | null) {
    if (!files) return
    const list = Array.from(files)
    const txts = list.filter((f) => f.name.toLowerCase().endsWith('.txt'))
    const pdfs = list.filter((f) => f.name.toLowerCase().endsWith('.pdf'))
    setTxtFiles((prev) => [...prev, ...txts])
    if (pdfs.length > 0) {
      setPdfNames((prev) => [...prev, ...pdfs.map((f) => f.name)])
    }
  }

  async function buildProfile() {
    setBuildWarning(null)
    const texts: string[] = []
    // Pasted corpus: split on blank lines (Streamlit behaviour).
    for (const chunk of paste.split(/\n\s*\n/)) {
      if (chunk.trim()) texts.push(chunk.trim())
    }
    for (const f of txtFiles) {
      try {
        const t = await f.text()
        if (t.trim()) texts.push(t)
      } catch {
        setBuildWarning(`Could not read ${f.name}.`)
      }
    }
    if (texts.length === 0) {
      setBuildWarning('Upload at least one file or paste some text first.')
      return
    }
    setBuilding(true)
    try {
      const built = await apiPost<StyleProfile>('/writing/style-profile', { texts })
      setProfileAndNotify(built)
      pushToast('Style profile built.')
      if (projectId) {
        try {
          await apiPost(`/memory/projects/${projectId}/decisions`, {
            decision_type: 'style_profile',
            details: built,
            user_approved: true,
          })
          pushToast('Style profile saved to this project — it will be used for every manuscript drafted here.')
          // Reload so the version + history reflect the saved profile.
          await loadProfile()
        } catch (err) {
          pushApiError(err, 'Profile built but could not be saved to the project')
        }
      }
    } catch (err) {
      pushApiError(err, 'Could not build style profile')
    } finally {
      setBuilding(false)
    }
  }

  /** Round 5k: relearn the profile from the project's papers + approved manuscripts. */
  async function rebuildProfile() {
    if (!projectId) return
    setRebuilding(true)
    try {
      const res = await apiPost<StyleProfileResponse>(
        `/writing/style-profile/${projectId}/rebuild`,
        {},
      )
      applyResponse(res)
      pushToast(
        `Style profile rebuilt${typeof res?.version === 'number' ? ` (v${res.version})` : ''} — relearned from the project's papers and approved manuscripts.`,
      )
    } catch (err) {
      pushApiError(err, 'Could not rebuild style profile')
    } finally {
      setRebuilding(false)
    }
  }

  const fav = connectors(profile?.favored_connectors)
  const method = asString(profile?.method)

  return (
    <Card>
      <CardHeader
        title="🎨 Style profile (from your own texts)"
        sub="Learned from your writing — auto-updates when papers are added or manuscripts are approved."
      />
      <CardBody className="space-y-4">
        {loading ? (
          <p className="text-sm text-zinc-500">Loading…</p>
        ) : profile ? (
          <>
            <p className="text-sm text-zinc-600 dark:text-zinc-300">
              Current profile{version !== null && <> (v{version})</>} — updated{' '}
              {updatedAt ? fmtDate(updatedAt) : '—'}
              {trigger && (
                <>
                  {' '}· trigger <code className="rounded bg-zinc-100 px-1 dark:bg-zinc-800">{trigger}</code>
                </>
              )}
            </p>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              <Metric label="Avg sentence length" value={num(profile.avg_sentence_length_words)} hint="words / sentence" />
              <Metric label="Passive constructions" value={num(profile.passive_constructions_per_1000w)} hint="per 1000 words" />
              <Metric label="Hedging" value={num(profile.hedging_per_1000w)} hint="per 1000 words" />
              <Metric label="First person" value={num(profile.first_person_per_1000w)} hint="per 1000 words" />
              <Metric label="Avg paragraph length" value={num(profile.avg_paragraph_length_sentences)} hint="sentences / paragraph" />
              <Metric label="Avg word length" value={num(profile.avg_word_length_chars)} hint="characters / word" />
            </div>
            <div className="text-sm">
              <span className="font-medium text-zinc-700 dark:text-zinc-300">Favored connectors: </span>
              {fav.length > 0 ? (
                <span className="text-zinc-600 dark:text-zinc-300">
                  {fav.map(([k, n]) => `${k} (${n})`).join(', ')}
                </span>
              ) : (
                <span className="text-zinc-400">—</span>
              )}
            </div>
            <p className="text-sm text-zinc-500 dark:text-zinc-400">
              Learned from: {nPapers === null ? '—' : nPapers} paper(s) in this project
              {' · '}
              {nApproved === null ? '—' : nApproved} approved manuscript(s)
              {nTexts !== null && <> · {nTexts} text(s) in the profile corpus</>}
            </p>
            {method && <p className="text-xs italic text-zinc-500 dark:text-zinc-400">{method}</p>}
            <details className="text-sm">
              <summary className="cursor-pointer font-medium text-teal-600 dark:text-teal-400">
                Raw profile JSON
              </summary>
              <div className="mt-2">
                <JsonView data={profile} />
              </div>
            </details>
            {history.length > 0 && (
              <div>
                <h4 className="mb-2 text-sm font-medium text-zinc-700 dark:text-zinc-300">
                  Version history ({history.length} version{history.length === 1 ? '' : 's'})
                </h4>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-zinc-200 text-zinc-500 dark:border-zinc-800">
                        <th className="py-1 pr-2">v</th>
                        <th className="py-1 pr-2">Trigger</th>
                        <th className="py-1 pr-2">Updated</th>
                        <th className="py-1 pr-2">Words/sent</th>
                        <th className="py-1 pr-2">Passive/1000</th>
                        <th className="py-1 pr-2">Hedging/1000</th>
                        <th className="py-1 pr-2">First person/1000</th>
                        <th className="py-1 pr-2">Papers</th>
                        <th className="py-1">Manuscripts</th>
                      </tr>
                    </thead>
                    <tbody>
                      {history.map((h, i) => (
                        <tr
                          key={h.version ?? i}
                          className="border-b border-zinc-100 text-zinc-600 dark:border-zinc-800/60 dark:text-zinc-300"
                        >
                          <td className="py-1 pr-2 font-medium">v{h.version ?? '—'}</td>
                          <td className="py-1 pr-2">{h.trigger ?? '—'}</td>
                          <td className="py-1 pr-2">{h.created_at ? fmtDate(h.created_at) : '—'}</td>
                          <td className="py-1 pr-2">{num(h.avg_sentence_length_words)}</td>
                          <td className="py-1 pr-2">{num(h.passive_constructions_per_1000w)}</td>
                          <td className="py-1 pr-2">{num(h.hedging_per_1000w)}</td>
                          <td className="py-1 pr-2">{num(h.first_person_per_1000w)}</td>
                          <td className="py-1 pr-2">{num(h.n_papers)}</td>
                          <td className="py-1">{num(h.n_approved_manuscripts)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </>
        ) : (
          <p className="text-sm text-zinc-500 dark:text-zinc-400">
            No style profile saved for this project yet — build one below.
          </p>
        )}

        <div className="space-y-3 border-t border-zinc-200 pt-4 dark:border-zinc-800">
          <Field label="Upload your papers (.txt — multiple allowed)">
            <Input
              type="file"
              accept=".txt,.pdf"
              multiple
              onChange={(e) => onFilesPicked(e.target.files)}
            />
          </Field>
          {txtFiles.length > 0 && (
            <p className="text-xs text-zinc-500">
              {txtFiles.length} .txt file(s) ready: {txtFiles.map((f) => f.name).join(', ')}
            </p>
          )}
          {pdfNames.length > 0 && (
            <Alert tone="warning">
              PDF text extraction for style profiles currently needs the papers already in
              the bank — paste text or upload .txt. Skipped PDF(s): {pdfNames.join(', ')}
            </Alert>
          )}
          <Field label="Or paste 1+ of your own texts (blank line between texts)">
            <Textarea
              value={paste}
              onChange={(e) => setPaste(e.target.value)}
              rows={5}
              placeholder="Paste your own writing here…"
            />
          </Field>
          {buildWarning && <Alert tone="warning">{buildWarning}</Alert>}
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" onClick={buildProfile} loading={building}>
              Build style profile
            </Button>
            {projectId && (
              <Button variant="secondary" onClick={rebuildProfile} loading={rebuilding}>
                Rebuild from papers + approved manuscripts
              </Button>
            )}
          </div>
        </div>
      </CardBody>
    </Card>
  )
}
