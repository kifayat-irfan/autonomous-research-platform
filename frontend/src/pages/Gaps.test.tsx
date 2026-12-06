/**
 * Gaps page tests (mocked fetch): happy-path render of gap briefs, and the
 * Round 5h rule — a failed gap review keeps its error visible and does
 * NOT clear the gap list.
 */
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import GapsPage from './Gaps'
import { AppProvider, useApp } from '../lib/store'
import type { Gap, Project, Task } from '../lib/types'

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

const PROJECTS: Project[] = [
  { id: 'proj-1', name: 'Mobility Research', description: null, keywords: null, status: 'active' },
]

function makeGap(overrides: Partial<Gap> = {}): Gap {
  return {
    id: 'gap-00000001',
    project_id: 'proj-1',
    task_id: null,
    gap_statement: 'How does trust calibration change over repeated AV rides?',
    gap_type: 'empirical',
    known_summary: 'Trust rises after first exposure.',
    unknown_summary: 'Long-term calibration is unstudied.',
    supporting_evidence: [
      { paper_id: 'p1', title: 'Trust in AVs', source_link: 'https://example.org/p1', page_number: 4 },
    ],
    counter_search_query: 'trust calibration autonomous vehicles longitudinal',
    counter_search_results: [
      {
        title: 'A longitudinal study of AV trust',
        doi: '10.1/abc',
        source_link: 'https://example.org/p2',
        source_api: 'semantic_scholar',
        relevance_note: 'Related but different population',
      },
    ],
    importance_score: 8,
    feasibility_score: 7,
    verification_status: 'challenged_pass',
    researcher_decision: 'pending',
    researcher_note: null,
    design_type: null,
    created_at: null,
    ...overrides,
  }
}

const TASKS: Task[] = [
  {
    task_id: 'task-00000001',
    agent_name: 'supervisor',
    query: 'trust calibration in robotaxis',
    project_id: 'proj-1',
    status: 'needs_gap_approval',
    limit: 10,
    sources: null,
    execution_log: '',
    error: null,
    duration_seconds: null,
    started_at: null,
    finished_at: null,
    created_at: null,
  },
]

interface Call {
  method: string
  path: string
  body: unknown
}

let calls: Call[]
let reviewShouldFail: boolean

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
      <GapsPage />
    </AppProvider>,
  )
}

beforeEach(() => {
  localStorage.clear()
  calls = []
  reviewShouldFail = false
  const fetchMock: Mock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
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
    if (u.pathname === '/api/supervisor/tasks') return json(TASKS)
    if (u.pathname === '/api/gaps' && method === 'GET') return json([makeGap()])
    if (u.pathname === '/api/gaps/analyze' && method === 'POST') return json([makeGap()])
    if (u.pathname === '/api/gaps/gap-00000001/review' && method === 'POST') {
      if (reviewShouldFail) {
        return json(
          {
            detail:
              'Gap was disproved by the novelty challenge — it cannot be approved as novel. Narrow or drop it instead.',
          },
          400,
        )
      }
      return json(makeGap({ researcher_decision: 'approved' }))
    }
    if (u.pathname === '/api/cross-domain/notes') return json([])
    throw new Error(`unexpected fetch ${method} ${u.pathname}`)
  })
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('Gaps page', () => {
  it('renders gap briefs with badges, scores and evidence', async () => {
    const user = userEvent.setup()
    renderPage()

    expect(
      await screen.findByText('How does trust calibration change over repeated AV rides?'),
    ).toBeInTheDocument()
    expect(screen.getByText('empirical')).toBeInTheDocument()
    expect(screen.getByText('challenged_pass')).toBeInTheDocument()
    expect(screen.getByText(/Importance/)).toBeInTheDocument()
    expect(screen.getByText(/8\/10/)).toBeInTheDocument()
    expect(screen.getByText(/7\/10/)).toBeInTheDocument()

    // Active-task banner from the store.
    expect(screen.getByText(/Active task:/)).toBeInTheDocument()

    // Known vs unknown expander.
    await user.click(screen.getByRole('button', { name: 'Known vs unknown' }))
    expect(screen.getByText(/Trust rises after first exposure/)).toBeInTheDocument()
    expect(screen.getByText(/Long-term calibration is unstudied/)).toBeInTheDocument()

    // Supporting evidence expander links to the source.
    await user.click(screen.getByRole('button', { name: /Supporting evidence \(1\)/ }))
    expect(screen.getByRole('link', { name: 'Trust in AVs' })).toHaveAttribute(
      'href',
      'https://example.org/p1',
    )

    // Task-linked advance section lists the waiting task.
    expect(screen.getByText('🔗 Advance pipeline (task-linked)')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Advance to design/ })).toBeInTheDocument()
  })

  it('keeps a failed gap-review error visible and does NOT clear the gap', async () => {
    const user = userEvent.setup()
    reviewShouldFail = true
    renderPage()
    await screen.findByText('How does trust calibration change over repeated AV rides?')

    await user.click(screen.getByRole('button', { name: 'Approve' }))

    // The backend detail stays on screen (alongside the active-task banner).
    const banner = await screen.findByText(
      /Backend POST \/gaps\/gap-00000001\/review failed \(400\): Gap was disproved by the novelty challenge/,
    )
    expect(banner).toBeInTheDocument()
    // The gap list was NOT refreshed (only the mount GET happened).
    await waitFor(() => {
      expect(
        calls.filter((c) => c.method === 'GET' && c.path.startsWith('/api/gaps')).length,
      ).toBe(1)
    })
    // The gap is still there, still pending.
    expect(
      screen.getByText('How does trust calibration change over repeated AV rides?'),
    ).toBeInTheDocument()
    expect(screen.getByText(/researcher: pending/)).toBeInTheDocument()
  })
})
