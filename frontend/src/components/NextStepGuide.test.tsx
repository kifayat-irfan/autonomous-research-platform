/**
 * NextStepGuide tests:
 * - step mapping: every pipeline page maps to the right step + next tab,
 *   Journal is terminal, Review/Intel/Tasks are off-path;
 * - rendering with a mocked task state: a done step reads as done,
 *   no-task state shows the start line;
 * - the Hide/Show guide toggle persists in localStorage.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import NextStepGuide from '../components/NextStepGuide'
import { getNextStep, stepIndexForTab } from '../lib/nextStep'
import { AppProvider } from '../lib/store'
import type { TabId, Task } from '../lib/types'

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

function renderGuide(tab: TabId, task: Task | null) {
  return render(
    <AppProvider>
      <NextStepGuide tab={tab} task={task} />
    </AppProvider>,
  )
}

describe('step mapping (getNextStep)', () => {
  // Each row: tab, task status that puts the task ON that step,
  // expected heading, expected next tab, expected button label.
  const cases: [TabId, string, string, TabId, string][] = [
    ['discovery', 'queued', 'Step 1 of 9 — Discovery', 'evidence', 'Next: Go to Evidence'],
    ['evidence', 'needs_approval', 'Step 2 of 9 — Evidence', 'gaps', 'Next: Go to Gaps'],
    ['gaps', 'needs_gap_approval', 'Step 3 of 9 — Gaps', 'protocols', 'Next: Go to Protocol'],
    ['protocols', 'needs_protocol_approval', 'Step 4 of 9 — Protocol', 'audit', 'Next: Go to Audit'],
    ['audit', 'blocked', 'Step 5 of 9 — Audit', 'analysis', 'Next: Go to Analysis'],
    ['analysis', 'needs_analysis_approval', 'Step 6 of 9 — Analysis', 'writing', 'Next: Go to Writing'],
    ['writing', 'needs_manuscript_approval', 'Step 7 of 9 — Writing', 'audit', 'Next: Go to Final audit'],
  ]
  it.each(cases)('%s with status %s maps to %s, next %s', (tab, status, heading, nextTab, buttonLabel) => {
    const info = getNextStep(tab, makeTask({ status }))
    expect(info.kind).toBe('pipeline')
    expect(info.heading).toBe(heading)
    expect(info.nextTab).toBe(nextTab)
    expect(info.buttonLabel).toBe(buttonLabel)
    expect(info.done).toBe(false)
  })

  it('Audit with a writing-stage task is the final audit (step 8) and comes later', () => {
    const info = getNextStep('audit', makeTask({ status: 'needs_manuscript_approval' }))
    expect(info.heading).toBe('Step 8 of 9 — Final audit')
    expect(info.action).toMatch(/finish Step 7 \(Writing\) first/)
    expect(info.nextTab).toBe('writing')
    expect(info.buttonLabel).toBe('Back to Step 7 — Writing')
  })

  it('maps each pipeline tab to its step index', () => {
    expect(stepIndexForTab('discovery', 0)).toBe(0)
    expect(stepIndexForTab('evidence', 1)).toBe(1)
    expect(stepIndexForTab('gaps', 2)).toBe(2)
    expect(stepIndexForTab('protocols', 3)).toBe(3)
    expect(stepIndexForTab('analysis', 5)).toBe(5)
    expect(stepIndexForTab('writing', 6)).toBe(6)
    expect(stepIndexForTab('journal', 8)).toBe(8)
    expect(stepIndexForTab('home', 0)).toBeNull()
    expect(stepIndexForTab('review', 0)).toBeNull()
    expect(stepIndexForTab('intel', 0)).toBeNull()
    expect(stepIndexForTab('tasks', 0)).toBeNull()
  })

  it('Audit is step 5 early in the pipeline and step 8 (final audit) once past analysis', () => {
    expect(stepIndexForTab('audit', 0)).toBe(4)
    expect(stepIndexForTab('audit', 4)).toBe(4)
    expect(stepIndexForTab('audit', 5)).toBe(7)
    expect(stepIndexForTab('audit', 6)).toBe(7)
  })

  it('Journal is terminal: never a Next button, always the wrap-up line', () => {
    // Mid-pipeline task: Journal is still to come, so the button goes back
    // to the current step — but it is never a "Next" button.
    const mid = getNextStep('journal', makeTask({ status: 'needs_manuscript_approval' }))
    expect(mid.heading).toBe('Step 9 of 9 — Journal')
    expect(mid.nextTab).toBe('writing')
    expect(mid.buttonLabel).toBe('Back to Step 7 — Writing')
    expect(mid.buttonLabel).not.toMatch(/^Next:/)
    expect(mid.note).toMatch(/Pipeline complete/)

    // No task at all: no button, wrap-up line still shown.
    const none = getNextStep('journal', null)
    expect(none.heading).toBe('Step 9 of 9 — Journal')
    expect(none.nextTab).toBeNull()
    expect(none.buttonLabel).toBeNull()
    expect(none.note).toMatch(/Pipeline complete/)
  })

  it('Review, Intel and Tasks are off-path and point back to the current step', () => {
    for (const tab of ['review', 'intel', 'tasks'] as const) {
      const info = getNextStep(tab, makeTask({ status: 'needs_gap_approval' }))
      expect(info.kind).toBe('offpath')
      expect(info.heading).toMatch(/not part of the main pipeline/)
      expect(info.action).toMatch(/not part of the main pipeline — use it any time/)
      expect(info.nextTab).toBe('gaps')
      expect(info.buttonLabel).toBe('Back to Step 3 — Gaps')
    }
  })

  it('Home with no task is the start; with a task it points at the current step', () => {
    const start = getNextStep('home', null)
    expect(start.heading).toBe('Start here')
    expect(start.nextTab).toBe('discovery')
    expect(start.buttonLabel).toBe('Go to Discovery')

    const current = getNextStep('home', makeTask({ status: 'needs_gap_approval' }))
    expect(current.heading).toBe('Step 3 of 9 — Gaps')
    expect(current.nextTab).toBe('gaps')
    expect(current.buttonLabel).toBe('Go to Step 3 — Gaps')
  })

  it('a finished step reads as done and still points forward', () => {
    const info = getNextStep('discovery', makeTask({ status: 'needs_gap_approval' }))
    expect(info.done).toBe(true)
    expect(info.heading).toBe('✓ Step 1 of 9 — Discovery — Done')
    expect(info.action).toMatch(/Nothing to redo here/)
    expect(info.nextTab).toBe('evidence')
  })

  it('a step that comes later points back to the current step', () => {
    const info = getNextStep('writing', makeTask({ status: 'needs_gap_approval' }))
    expect(info.done).toBe(false)
    expect(info.heading).toBe('Step 7 of 9 — Writing')
    expect(info.action).toMatch(/finish Step 3 \(Gaps\) first/)
    expect(info.nextTab).toBe('gaps')
    expect(info.buttonLabel).toBe('Back to Step 3 — Gaps')
  })

  it('no task starts from Step 1 and says to create/select a project and task first', () => {
    const info = getNextStep('gaps', null)
    expect(info.heading).toBe('Step 3 of 9 — Gaps')
    expect(info.note).toMatch(/No active task yet/)
    expect(info.nextTab).toBe('protocols')
  })
})

describe('NextStepGuide rendering', () => {
  it('shows the Gaps step with its plain-language line and a Next button', () => {
    renderGuide('gaps', makeTask({ status: 'needs_gap_approval' }))
    expect(screen.getByText('Step 3 of 9 — Gaps')).toBeInTheDocument()
    expect(
      screen.getByText(
        'Approve the gap that names a real mechanism, reject the rest, then move on to design.',
      ),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Next: Go to Protocol/ })).toBeInTheDocument()
  })

  it('shows a done step as done and never asks to redo it', () => {
    renderGuide('discovery', makeTask({ status: 'needs_gap_approval' }))
    expect(screen.getByText('✓ Step 1 of 9 — Discovery — Done')).toBeInTheDocument()
    expect(screen.getByText(/Nothing to redo here/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Next: Go to Evidence/ })).toBeInTheDocument()
  })

  it('shows the start line when there is no task', () => {
    renderGuide('gaps', null)
    expect(screen.getByText('Step 3 of 9 — Gaps')).toBeInTheDocument()
    expect(screen.getByText(/No active task yet/)).toBeInTheDocument()
    expect(screen.getByText(/start a task from the Tasks tab first/)).toBeInTheDocument()
  })

  it('Journal shows the wrap-up line and no next button', () => {
    renderGuide('journal', makeTask({ status: 'needs_manuscript_approval' }))
    expect(screen.getByText('Step 9 of 9 — Journal')).toBeInTheDocument()
    expect(screen.getByText(/Pipeline complete/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Next: Go to/ })).not.toBeInTheDocument()
  })

  it('Review says it is off-path and offers a button back to the current step', () => {
    renderGuide('review', makeTask({ status: 'needs_gap_approval' }))
    expect(screen.getByText('Review — not part of the main pipeline')).toBeInTheDocument()
    expect(
      screen.getByText('This tab is not part of the main pipeline — use it any time.'),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Back to Step 3 — Gaps/ })).toBeInTheDocument()
  })

  it('Home with no task shows Start here and a button to Discovery', () => {
    renderGuide('home', null)
    expect(screen.getByText('Start here')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Go to Discovery/ })).toBeInTheDocument()
  })

  it('Hide guide collapses to Show guide, persists in localStorage, and restores', () => {
    renderGuide('gaps', makeTask({ status: 'needs_gap_approval' }))
    expect(screen.getByText('Step 3 of 9 — Gaps')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /Hide guide/ }))
    expect(screen.queryByText('Step 3 of 9 — Gaps')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Show guide/ })).toBeInTheDocument()
    expect(localStorage.getItem('rp_next_step_guide')).toBe('hidden')

    fireEvent.click(screen.getByRole('button', { name: /Show guide/ }))
    expect(screen.getByText('Step 3 of 9 — Gaps')).toBeInTheDocument()
    expect(localStorage.getItem('rp_next_step_guide')).toBe('visible')
  })

  it('stays hidden on a fresh render when localStorage says hidden (on by default otherwise)', () => {
    localStorage.setItem('rp_next_step_guide', 'hidden')
    renderGuide('gaps', makeTask({ status: 'needs_gap_approval' }))
    expect(screen.queryByText('Step 3 of 9 — Gaps')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Show guide/ })).toBeInTheDocument()
  })
})
