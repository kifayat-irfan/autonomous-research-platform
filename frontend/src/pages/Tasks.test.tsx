/**
 * Tasks page tests (mocked fetch): happy-path render + new-task creation,
 * and the Round 5h rule — a failed supervisor call keeps its error visible
 * and does NOT refresh the task list.
 */
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import TasksPage from './Tasks'
import { AppProvider, useApp } from '../lib/store'
import type { Project, Task } from '../lib/types'

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    task_id: 'task-00000001',
    agent_name: 'supervisor',
    query: 'trust calibration in robotaxis',
    project_id: 'proj-1',
    status: 'needs_approval',
    limit: 10,
    sources: ['semantic_scholar', 'pubmed'],
    execution_log: 'step 1 done\nstep 2 done',
    error: null,
    duration_seconds: 12.5,
    started_at: null,
    finished_at: null,
    created_at: null,
    ...overrides,
  }
}

const PROJECTS: Project[] = [
  { id: 'proj-1', name: 'Mobility Research', description: null, keywords: null, status: 'active' },
]

interface Call {
  method: string
  path: string
  body: unknown
}

let fetchMock: Mock
let calls: Call[]
let tasks: Task[]
let approveShouldFail: boolean

function ErrorStack() {
  const { errors } = useApp()
  return (
    <div>
      {errors.map((e) => (
        <div key={e.id} role="alert">
          {e.message}
        </div>
      ))}
    </div>
  )
}

function renderPage() {
  return render(
    <AppProvider>
      <ErrorStack />
      <TasksPage />
    </AppProvider>,
  )
}

beforeEach(() => {
  localStorage.clear()
  calls = []
  tasks = [
    makeTask(),
    makeTask({
      task_id: 'task-00000002',
      query: 'human-AI trust in AVs',
      status: 'failed',
      error: 'discovery exploded',
    }),
  ]
  approveShouldFail = false
  fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const u = new URL(String(input))
    const method = init?.method ?? 'GET'
    let body: unknown
    if (typeof init?.body === 'string' && init.body) {
      try {
        body = JSON.parse(init.body)
      } catch {
        body = init.body
      }
    }
    calls.push({ method, path: u.pathname + u.search, body })
    if (u.pathname === '/api/health') return json({ status: 'ok' })
    if (u.pathname === '/api/llm/status') return json({ configured: false })
    if (u.pathname === '/api/memory/projects') return json(PROJECTS)
    if (u.pathname === '/api/supervisor/tasks' && method === 'GET') return json(tasks)
    if (u.pathname === '/api/supervisor/tasks' && method === 'POST') {
      const created = makeTask({
        task_id: 'task-00000003',
        query: (body as { query: string }).query,
        status: 'needs_approval',
        duration_seconds: 4.2,
      })
      tasks = [...tasks, created]
      return json(created)
    }
    if (u.pathname === '/api/supervisor/tasks/task-00000001/approve' && method === 'POST') {
      if (approveShouldFail) {
        return json(
          { detail: "Task task-00000001 is not awaiting approval (status='verified')" },
          400,
        )
      }
      tasks = tasks.map((t) =>
        t.task_id === 'task-00000001' ? { ...t, status: 'verified' } : t,
      )
      return json(tasks[0])
    }
    if (u.pathname === '/api/gaps' && method === 'GET') return json([])
    throw new Error(`unexpected fetch ${method} ${u.pathname}`)
  })
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('Tasks page', () => {
  it('renders the task list with statuses, agent and duration', async () => {
    renderPage()
    // The query appears both in the Wizard header and in the task card;
    // the card is the button, the Wizard text is a plain span.
    await screen.findByRole('button', { name: /trust calibration in robotaxis/ })
    expect(screen.getByText('human-AI trust in AVs')).toBeInTheDocument()
    // Task expanders show the raw status as a badge.
    expect(screen.getAllByText('needs_approval').length).toBeGreaterThan(0)
    expect(screen.getByText('failed')).toBeInTheDocument()

    // Expand the first task: agent, duration and execution log.
    await userEvent.click(screen.getByRole('button', { name: /trust calibration in robotaxis/ }))
    expect(screen.getByText(/supervisor/)).toBeInTheDocument()
    expect(screen.getByText(/12.5s/)).toBeInTheDocument()
    await userEvent.click(screen.getByText(/Execution log/))
    expect(screen.getByText(/step 1 done/)).toBeInTheDocument()

    // Failed task shows its raw error banner.
    await userEvent.click(screen.getByRole('button', { name: /human-AI trust in AVs/ }))
    expect(screen.getByText('discovery exploded')).toBeInTheDocument()
    expect(screen.getByText(/Retry restarts the whole pipeline from discovery/)).toBeInTheDocument()
  })

  it('creates a new task and refreshes the list on success', async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByRole('button', { name: /trust calibration in robotaxis/ })
    await user.type(screen.getByLabelText(/New research task/), 'pedestrian trust in AVs')
    await user.click(screen.getByRole('button', { name: /Run supervised pipeline/ }))

    await waitFor(() => {
      expect(
        calls.some(
          (c) =>
            c.method === 'POST' &&
            c.path === '/api/supervisor/tasks' &&
            (c.body as { query: string }).query === 'pedestrian trust in AVs',
        ),
      ).toBe(true)
    })
    expect(await screen.findByText('pedestrian trust in AVs')).toBeInTheDocument()
    // Success refreshes the task list (a second GET after the mount one).
    expect(
      calls.filter((c) => c.method === 'GET' && c.path.startsWith('/api/supervisor/tasks'))
        .length,
    ).toBeGreaterThan(1)
  })

  it('keeps a failed approve error visible and does NOT refresh the list', async () => {
    const user = userEvent.setup()
    approveShouldFail = true
    renderPage()
    await screen.findByRole('button', { name: /trust calibration in robotaxis/ })

    await user.click(screen.getByRole('button', { name: /trust calibration in robotaxis/ }))
    const approve = await screen.findByRole('button', { name: 'Approve' })
    await user.click(approve)

    // The backend detail stays on screen…
    const banner = await screen.findByRole('alert')
    expect(banner).toHaveTextContent(
      "Backend POST /supervisor/tasks/task-00000001/approve failed (400): Task task-00000001 is not awaiting approval (status='verified')",
    )
    // …and the list was NOT refreshed (only the mount GET happened).
    expect(
      calls.filter((c) => c.method === 'GET' && c.path.startsWith('/api/supervisor/tasks'))
        .length,
    ).toBe(1)
    // The task still shows its original gate.
    expect(screen.getByRole('button', { name: 'Approve' })).toBeInTheDocument()
  })
})
