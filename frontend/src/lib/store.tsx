/**
 * App-wide state: backend URL, selected project, task list, active tab,
 * theme, and the global error/toast stacks.
 *
 * Error rule (Round 5h): errors are persistent — they stay on screen
 * until the user dismisses them. Success toasts auto-dismiss.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import { ApiError, apiGet, getBackendUrl, setBackendUrl as persistBackendUrl } from './api'
import type { Project, TabId, Task } from './types'

export interface AppError {
  id: number
  message: string
}

export interface Toast {
  id: number
  message: string
}

interface AppState {
  backendUrl: string
  setBackendUrl: (url: string) => void
  backendOnline: boolean | null
  llmConfigured: boolean
  llmModel: string | null
  llmLastError: string | null
  refreshConnection: () => Promise<void>
  projects: Project[]
  projectId: string | null
  setProjectId: (id: string | null) => void
  refreshProjects: () => Promise<void>
  tasks: Task[]
  refreshTasks: () => Promise<void>
  /** First task that is not verified/failed/blocked (the "active task"). */
  activeTask: Task | null
  activeTab: TabId
  navigate: (tab: TabId) => void
  errors: AppError[]
  pushError: (message: string) => void
  pushApiError: (err: unknown, fallback?: string) => void
  dismissError: (id: number) => void
  toasts: Toast[]
  pushToast: (message: string) => void
  dark: boolean
  toggleTheme: () => void
}

const AppContext = createContext<AppState | null>(null)

let errorSeq = 1
let toastSeq = 1

export function AppProvider({ children }: { children: ReactNode }) {
  const [backendUrl, setBackendUrlState] = useState(getBackendUrl)
  const [backendOnline, setBackendOnline] = useState<boolean | null>(null)
  const [llmConfigured, setLlmConfigured] = useState(false)
  const [llmModel, setLlmModel] = useState<string | null>(null)
  const [llmLastError, setLlmLastError] = useState<string | null>(null)
  const [projects, setProjects] = useState<Project[]>([])
  const [projectId, setProjectIdState] = useState<string | null>(() => {
    try {
      return localStorage.getItem('rp_project_id') || null
    } catch {
      return null
    }
  })
  const [tasks, setTasks] = useState<Task[]>([])
  const [activeTab, setActiveTab] = useState<TabId>('home')
  const [errors, setErrors] = useState<AppError[]>([])
  const [toasts, setToasts] = useState<Toast[]>([])
  const [dark, setDark] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('rp_theme')
      if (saved) return saved === 'dark'
      return true // default: dark (matches the old Streamlit look)
    } catch {
      return true
    }
  })

  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark)
    try {
      localStorage.setItem('rp_theme', dark ? 'dark' : 'light')
    } catch {
      /* ignore */
    }
  }, [dark])

  const pushError = useCallback((message: string) => {
    setErrors((prev) => [...prev, { id: errorSeq++, message }])
  }, [])

  const pushApiError = useCallback(
    (err: unknown, fallback = 'Request failed') => {
      if (err instanceof ApiError) pushError(err.banner())
      else if (err instanceof Error) pushError(`${fallback}: ${err.message}`)
      else pushError(fallback)
    },
    [pushError],
  )

  const dismissError = useCallback((id: number) => {
    setErrors((prev) => prev.filter((e) => e.id !== id))
  }, [])

  const pushToast = useCallback((message: string) => {
    const id = toastSeq++
    setToasts((prev) => [...prev, { id, message }])
    setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== id)), 5000)
  }, [])

  const refreshConnection = useCallback(async () => {
    try {
      await apiGet<{ status: string }>('/health')
      setBackendOnline(true)
    } catch {
      setBackendOnline(false)
    }
    try {
      const s = await apiGet<{ configured: boolean; model?: string | null; last_error?: string | null }>('/llm/status')
      setLlmConfigured(Boolean(s.configured))
      setLlmModel(s.model ?? null)
      setLlmLastError(s.last_error ?? null)
    } catch {
      /* LLM status is best-effort; backend-online state already covers it */
    }
  }, [])

  const refreshProjects = useCallback(async () => {
    try {
      const rows = await apiGet<Project[]>('/memory/projects')
      setProjects(rows)
      if (rows.length > 0) {
        setProjectIdState((cur) => {
          if (cur && rows.some((p) => p.id === cur)) return cur
          return rows[0].id
        })
      }
    } catch (err) {
      pushApiError(err, 'Could not load projects')
    }
  }, [pushApiError])

  const refreshTasks = useCallback(async () => {
    try {
      const rows = await apiGet<Task[]>('/supervisor/tasks', { limit: 100 })
      setTasks(rows)
    } catch (err) {
      pushApiError(err, 'Could not load tasks')
    }
  }, [pushApiError])

  const setBackendUrl = useCallback((url: string) => {
    persistBackendUrl(url)
    setBackendUrlState(url.replace(/\/$/, ''))
  }, [])

  const setProjectId = useCallback((id: string | null) => {
    setProjectIdState(id)
    try {
      if (id) localStorage.setItem('rp_project_id', id)
      else localStorage.removeItem('rp_project_id')
    } catch {
      /* ignore */
    }
  }, [])

  const navigate = useCallback((tab: TabId) => {
    setActiveTab(tab)
    window.scrollTo({ top: 0 })
  }, [])

  const toggleTheme = useCallback(() => setDark((d) => !d), [])

  useEffect(() => {
    void refreshConnection()
    void refreshProjects()
    void refreshTasks()
  }, [refreshConnection, refreshProjects, refreshTasks])

  const activeTask = useMemo(
    () => tasks.find((t) => !['verified', 'failed', 'blocked'].includes(t.status)) ?? null,
    [tasks],
  )

  const value: AppState = {
    backendUrl,
    setBackendUrl,
    backendOnline,
    llmConfigured,
    llmModel,
    llmLastError,
    refreshConnection,
    projects,
    projectId,
    setProjectId,
    refreshProjects,
    tasks,
    refreshTasks,
    activeTask,
    activeTab,
    navigate,
    errors,
    pushError,
    pushApiError,
    dismissError,
    toasts,
    pushToast,
    dark,
    toggleTheme,
  }

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>
}

export function useApp(): AppState {
  const ctx = useContext(AppContext)
  if (!ctx) throw new Error('useApp must be used inside <AppProvider>')
  return ctx
}
