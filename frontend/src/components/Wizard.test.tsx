/**
 * Wizard step-rendering tests: the active step follows the task status,
 * allDone marks every step complete, failed tasks show the failure note,
 * and no task renders the empty state.
 */
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Wizard from '../components/Wizard'
import { AppProvider } from '../lib/store'
import type { Task } from '../lib/types'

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
    project_id: null,
    status: 'queued',
    limit: 10,
    sources: ['semantic_scholar', 'pubmed'],
    execution_log: '',
    error: null,
    duration_seconds: null,
    started_at: null,
    finished_at: null,
    created_at: null,
    ...overrides,
  }
}

beforeEach(() => {
  localStorage.clear()
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL | Request) => {
      const u = new URL(String(input))
      if (u.pathname === '/api/health') return json({ status: 'ok' })
      if (u.pathname === '/api/llm/status') return json({ configured: false })
      if (u.pathname === '/api/memory/projects') return json([])
      if (u.pathname === '/api/supervisor/tasks') return json([])
      throw new Error(`unexpected fetch ${u.pathname}`)
    }),
  )
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function renderWizard(task: Task | null, allDone = false) {
  return render(
    <AppProvider>
      <Wizard task={task} allDone={allDone} />
    </AppProvider>,
  )
}

describe('Wizard', () => {
  it('shows the empty state when there is no task', () => {
    renderWizard(null)
    expect(screen.getByText('No active task yet. Start one from the Tasks tab — the wizard will guide you through each step, one at a time.')).toBeInTheDocument()
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
  })

  it('marks step 3 (Gaps) active for needs_gap_approval', () => {
    renderWizard(makeTask({ status: 'needs_gap_approval' }))
    expect(screen.getByText('Step 3 of 9: Gaps')).toBeInTheDocument()
    const gapsStep = screen.getByRole('button', { name: '3Gaps' })
    expect(gapsStep).toHaveAttribute('aria-current', 'step')
    expect(screen.getByText(/Review the gaps and approve the one worth studying/)).toBeInTheDocument()
  })

  it('marks step 1 (Discovery) active for a queued task', () => {
    renderWizard(makeTask({ status: 'queued' }))
    expect(screen.getByText('Step 1 of 9: Discovery')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '1Discovery' })).toHaveAttribute(
      'aria-current',
      'step',
    )
  })

  it('shows every step complete when verified and allDone', () => {
    renderWizard(makeTask({ status: 'verified' }), true)
    expect(screen.getByText('🎉 Pipeline complete — task verified')).toBeInTheDocument()
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '100')
    // No step is the current one when everything is done.
    expect(screen.queryByRole('button', { name: /Gaps/ })).not.toHaveAttribute(
      'aria-current',
      'step',
    )
  })

  it('shows the failure note for a failed task', () => {
    renderWizard(makeTask({ status: 'failed', error: 'discovery exploded' }))
    expect(screen.getByText(/This task failed: discovery exploded/)).toBeInTheDocument()
    expect(screen.getByText(/Re-attempt the failed step from its tab/)).toBeInTheDocument()
  })

  it('shows step 2 (Evidence) active for needs_approval', () => {
    renderWizard(makeTask({ status: 'needs_approval' }))
    expect(screen.getByText('Step 2 of 9: Evidence')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '2Evidence' })).toHaveAttribute(
      'aria-current',
      'step',
    )
  })
})
