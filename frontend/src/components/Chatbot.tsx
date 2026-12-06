/**
 * Floating assistant — bottom-right mascot button opening a chat panel.
 * Asks /assistant/chat, or /assistant/chat-image when a screenshot is
 * attached. The method that read the screenshot is shown under each
 * answer ("sensenova-vision" / "ocr" / "none") with the vision failure
 * reason when the fallback happened (contract §3).
 */
import { useRef, useState } from 'react'
import { Bot, ImagePlus, Send, X } from 'lucide-react'
import { ApiError, apiPost, apiPostForm } from '../lib/api'
import { useApp } from '../lib/store'
import type { AssistantAnswer } from '../lib/types'
import { Alert, Button, Input } from './ui'

interface HistoryEntry {
  q: string
  a: string
  prov?: string | null
  sources: string[]
  method?: string | null
  vision_error?: string | null
  shot_text?: string | null
}

function methodLabel(entry: HistoryEntry) {
  if (entry.method === 'sensenova-vision') return '📷 Screenshot read via: SenseNova vision'
  if (entry.method === 'ocr') return '📷 Screenshot read via: OCR (Tesseract — on this PC)'
  if (entry.method === 'none') return '📷 Screenshot could not be read — paste the visible text'
  return null
}

export default function Chatbot() {
  const { pushApiError } = useApp()
  const [open, setOpen] = useState(false)
  const [question, setQuestion] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [preview, setPreview] = useState<string | null>(null)
  const [history, setHistory] = useState<HistoryEntry[]>([])
  const [asking, setAsking] = useState(false)
  const [localError, setLocalError] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  function pickFile(f: File | null) {
    setFile(f)
    setPreview((prev) => {
      if (prev) URL.revokeObjectURL(prev)
      return f ? URL.createObjectURL(f) : null
    })
  }

  async function ask() {
    const q = question.trim()
    if (!q) return
    setAsking(true)
    setLocalError(null)
    try {
      let ans: AssistantAnswer
      if (file) {
        ans = await apiPostForm<AssistantAnswer>('/assistant/chat-image', { question: q }, 'file', file)
      } else {
        ans = await apiPost<AssistantAnswer>('/assistant/chat', { question: q })
      }
      const entry: HistoryEntry = {
        q,
        a: ans.answer,
        prov: ans.provenance,
        sources: ans.sources ?? [],
        method: ans.screenshot_method,
        vision_error: ans.vision_error,
        shot_text: ans.screenshot_text,
      }
      setHistory((prev) => [entry, ...prev].slice(0, 5))
      setQuestion('')
    } catch (err) {
      pushApiError(err, 'Assistant is unreachable')
      setLocalError('Assistant is unreachable — check the backend is running.')
      if (err instanceof ApiError) setLocalError(err.banner())
    } finally {
      setAsking(false)
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label="Ask the assistant"
        aria-expanded={open}
        className="fixed bottom-6 right-6 z-50 h-16 w-16 overflow-hidden rounded-full border-2 border-white/40 shadow-xl transition-transform hover:scale-105 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-500"
      >
        <img src="/assistant_mascot.webp" alt="" className="h-full w-full object-cover" />
      </button>

      {open && (
        <section
          aria-label="Assistant chat"
          className="fixed bottom-24 right-4 z-50 flex max-h-[70vh] w-[calc(100vw-2rem)] max-w-md flex-col overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-2xl dark:border-zinc-700 dark:bg-zinc-900 sm:right-6"
        >
          <header className="flex items-center justify-between border-b border-zinc-200 px-4 py-3 dark:border-zinc-800">
            <div className="flex items-center gap-2">
              <Bot className="h-5 w-5 text-teal-600" aria-hidden />
              <h2 className="font-semibold text-zinc-900 dark:text-zinc-50">Ask the assistant</h2>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Close chat"
              className="rounded-lg p-1 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"
            >
              <X className="h-5 w-5" aria-hidden />
            </button>
          </header>

          <div className="flex-1 overflow-y-auto px-4 py-3">
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Ask about this platform — how to run it, what each agent does, the pipeline steps,
              troubleshooting. Answers come from the platform&apos;s own docs. A screenshot is
              read with SenseNova vision first; if that fails it falls back to local OCR on your
              PC automatically — the method is shown under each answer.
            </p>

            {history.slice(0, 3).map((h, i) => (
              <article
                key={`${h.q}-${i}`}
                className="mt-3 rounded-lg border border-zinc-200 p-3 dark:border-zinc-800"
              >
                <p className="text-sm">
                  <strong>Q:</strong> {h.q}
                </p>
                {methodLabel(h) && (
                  <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">{methodLabel(h)}</p>
                )}
                {h.method === 'ocr' && h.vision_error && (
                  <p className="mt-0.5 text-xs text-amber-600 dark:text-amber-400">
                    Vision failed: {h.vision_error} — fell back to OCR
                  </p>
                )}
                {h.method === 'none' && h.vision_error && (
                  <p className="mt-0.5 text-xs text-amber-600 dark:text-amber-400">
                    Vision failed: {h.vision_error}
                  </p>
                )}
                {h.shot_text && (
                  <details className="mt-2 text-xs">
                    <summary className="cursor-pointer font-medium text-zinc-600 dark:text-zinc-300">
                      📝 What the screenshot showed
                    </summary>
                    <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap rounded bg-zinc-100 p-2 dark:bg-zinc-950">
                      {h.shot_text}
                    </pre>
                  </details>
                )}
                <p className="mt-2 whitespace-pre-wrap text-sm text-zinc-800 dark:text-zinc-200">
                  {h.a}
                </p>
                <p className="mt-1 text-xs text-zinc-400">
                  via {h.prov ?? 'template'}
                  {h.sources.length > 0 && ` · sources: ${h.sources.join(', ')}`}
                </p>
              </article>
            ))}
            {history.length === 0 && (
              <p className="mt-3 text-sm text-zinc-400">No questions yet — ask something below.</p>
            )}
          </div>

          <footer className="border-t border-zinc-200 px-4 py-3 dark:border-zinc-800">
            {localError && (
              <div className="mb-2">
                <Alert tone="error" onClose={() => setLocalError(null)}>
                  {localError}
                </Alert>
              </div>
            )}
            <input
              ref={fileRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="hidden"
              onChange={(e) => pickFile(e.target.files?.[0] ?? null)}
              aria-label="Screenshot (optional)"
            />
            {preview && (
              <div className="relative mb-2">
                <img src={preview} alt="Your screenshot." className="max-h-32 rounded-lg border" />
                <button
                  type="button"
                  onClick={() => pickFile(null)}
                  aria-label="Remove screenshot"
                  className="absolute right-1 top-1 rounded-full bg-black/60 p-1 text-white"
                >
                  <X className="h-3 w-3" aria-hidden />
                </button>
              </div>
            )}
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                aria-label="Attach a screenshot"
                title="Attach a screenshot"
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-zinc-300 text-zinc-600 hover:bg-zinc-50 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
              >
                <ImagePlus className="h-5 w-5" aria-hidden />
              </button>
              <Input
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void ask()
                }}
                placeholder="e.g. How do I run the analysis?"
                aria-label="Your question"
              />
              <Button variant="primary" onClick={() => void ask()} loading={asking} aria-label="Ask">
                <Send className="h-4 w-4" aria-hidden />
              </Button>
            </div>
          </footer>
        </section>
      )}
    </>
  )
}
