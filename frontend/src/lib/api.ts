/**
 * Backend API client — mirrors the Streamlit helpers in ui/app.py
 * (api_get / api_post / api_delete / api_post_rerun) with one hard rule
 * from Round 5h: a failed call NEVER triggers a reload/redirect, so the
 * error stays visible. Callers decide when to refresh after success.
 *
 * Base URL is editable in the sidebar and stored in localStorage
 * (default http://localhost:8000). All paths are relative to /api.
 */

const STORAGE_KEY = 'rp_backend_url'
export const DEFAULT_BACKEND_URL = 'http://localhost:8000'

export function getBackendUrl(): string {
  try {
    return (localStorage.getItem(STORAGE_KEY) || DEFAULT_BACKEND_URL).replace(/\/$/, '')
  } catch {
    return DEFAULT_BACKEND_URL
  }
}

export function setBackendUrl(url: string): void {
  try {
    localStorage.setItem(STORAGE_KEY, url.replace(/\/$/, ''))
  } catch {
    /* storage unavailable — keep in-memory default */
  }
}

export class ApiError extends Error {
  status: number | null
  path: string
  method: string

  constructor(method: string, path: string, status: number | null, detail: string) {
    super(detail)
    this.name = 'ApiError'
    this.method = method
    this.path = path
    this.status = status
  }

  /** Short one-line banner text, e.g. "Backend POST /supervisor/tasks failed (400): …" */
  banner(): string {
    const code = this.status ? ` (${this.status})` : ''
    return `Backend ${this.method} ${this.path} failed${code}: ${this.message}`
  }
}

function apiUrl(path: string): string {
  return `${getBackendUrl()}/api${path.startsWith('/') ? path : `/${path}`}`
}

/** Extract the backend's `detail` (string, or a list for 422 validation errors). */
async function extractDetail(res: Response): Promise<string> {
  const text = await res.text()
  if (!text) return res.statusText || `HTTP ${res.status}`
  try {
    const data = JSON.parse(text)
    const detail = data?.detail
    if (typeof detail === 'string') return detail
    if (detail != null) return JSON.stringify(detail)
    return text.slice(0, 300)
  } catch {
    return text.slice(0, 300)
  }
}

async function handleResponse<T>(method: string, path: string, res: Response): Promise<T> {
  if (res.ok) {
    const text = await res.text()
    if (!text) return undefined as T
    try {
      return JSON.parse(text) as T
    } catch {
      return text as T
    }
  }
  throw new ApiError(method, path, res.status, await extractDetail(res))
}

async function request<T>(
  method: string,
  path: string,
  init: RequestInit,
  timeoutMs = 300_000,
): Promise<T> {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const res = await fetch(apiUrl(path), { ...init, signal: ctrl.signal })
    return await handleResponse<T>(method, path, res)
  } catch (err) {
    if (err instanceof ApiError) throw err
    const reason = err instanceof Error ? err.message : String(err)
    throw new ApiError(method, path, null, reason)
  } finally {
    clearTimeout(timer)
  }
}

export async function apiGet<T>(path: string, params?: Record<string, string | number | boolean | undefined>): Promise<T> {
  const qs = new URLSearchParams()
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== null && v !== '') qs.set(k, String(v))
    }
  }
  const q = qs.toString()
  return request<T>('GET', q ? `${path}?${q}` : path, {}, 60_000)
}

export async function apiPost<T>(path: string, body?: unknown, params?: Record<string, string | number | boolean | undefined>): Promise<T> {
  const qs = new URLSearchParams()
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== null && v !== '') qs.set(k, String(v))
    }
  }
  const q = qs.toString()
  return request<T>('POST', q ? `${path}?${q}` : path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
}

export async function apiPatch<T>(path: string, body?: unknown): Promise<T> {
  return request<T>('PATCH', path, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
}

export async function apiDelete<T>(path: string, params?: Record<string, string | number | boolean | undefined>): Promise<T> {
  const qs = new URLSearchParams()
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== null && v !== '') qs.set(k, String(v))
    }
  }
  const q = qs.toString()
  return request<T>('DELETE', q ? `${path}?${q}` : path, { method: 'DELETE' }, 120_000)
}

/** POST multipart form (file uploads). `fields` are plain string form fields. */
export async function apiPostForm<T>(
  path: string,
  fields: Record<string, string>,
  fileField: string,
  file: File,
): Promise<T> {
  const form = new FormData()
  for (const [k, v] of Object.entries(fields)) form.append(k, v)
  form.append(fileField, file, file.name)
  return request<T>('POST', path, { method: 'POST', body: form })
}

/** POST multipart form without a file (form-encoded fields only). */
export async function apiPostFormFields<T>(path: string, fields: Record<string, string>): Promise<T> {
  const form = new FormData()
  for (const [k, v] of Object.entries(fields)) form.append(k, v)
  return request<T>('POST', path, { method: 'POST', body: form })
}

/** Raw file download via GET (repro script, .docx, coding dataset). Throws ApiError on failure. */
export async function apiDownload(path: string, filename: string): Promise<void> {
  const res = await fetch(apiUrl(path))
  if (!res.ok) {
    throw new ApiError('GET', path, res.status, await extractDetail(res))
  }
  const blob = await res.blob()
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** Open a backend-served file (e.g. a paper PDF) in a new tab. */
export function backendFileUrl(path: string): string {
  return apiUrl(path)
}

/**
 * Read only the header row of a CSV file, client-side (no upload).
 * Mirrors the Streamlit behaviour: column dropdowns come from the header;
 * on parse failure returns [] and callers fall back to text inputs.
 */
export async function readCsvHeader(file: File): Promise<string[]> {
  try {
    const text = (await file.slice(0, 64 * 1024).text()).split(/\r?\n/)[0] ?? ''
    if (!text.trim()) return []
    // Minimal CSV header split: handles quoted headers containing commas.
    const cols: string[] = []
    let cur = ''
    let quoted = false
    for (let i = 0; i < text.length; i++) {
      const ch = text[i]
      if (ch === '"') {
        quoted = !quoted
      } else if (ch === ',' && !quoted) {
        cols.push(cur.trim())
        cur = ''
      } else {
        cur += ch
      }
    }
    cols.push(cur.trim())
    return cols.map((c) => c.replace(/^"|"$/g, '')).filter(Boolean)
  } catch {
    return []
  }
}
