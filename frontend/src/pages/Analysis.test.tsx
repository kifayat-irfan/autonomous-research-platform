/**
 * Analysis page tests (contract §11): happy-path run list rendering and
 * the Round 5h rule — a failed run keeps its error visible instead of
 * reloading away. fetch is mocked; the page renders inside a real
 * <AppProvider>.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AppProvider, useApp } from '../lib/store'
import AnalysisPage from './Analysis'

const PROJECT = { id: 'p1', name: 'Test Project', status: 'active' }

const RUN = {
  id: 'run12345678-aaaa-bbbb-cccc-dddddddddddd',
  project_id: 'p1',
  task_id: null,
  protocol_id: null,
  dataset_name: 'survey.csv',
  dataset_checksum: 'aabbccddeeff00112233445566778899',
  analysis_type: 'descriptive',
  analysis_config: {},
  cleaning_report: { n_rows_clean: 42 },
  results: { mean_trust: 3.5 },
  script_path: null,
  approval_status: 'pending',
  researcher_note: null,
  created_at: '2026-12-06T10:00:00Z',
}

/** Renders the store's persistent error stack (normally shown by Layout). */
function ErrorProbe() {
  const { errors } = useApp()
  return <div data-testid="error-probe">{errors.map((e) => e.message).join(' | ')}</div>
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function installFetch(opts: { runs?: unknown[]; runPost?: Response } = {}) {
  const calls: { url: string; method: string }[] = []
  const mock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input)
    calls.push({ url, method: init?.method ?? 'GET' })
    if (url.includes('/health')) return json({ status: 'ok' })
    if (url.includes('/llm/status')) return json({ configured: false })
    if (url.includes('/memory/projects')) return json([PROJECT])
    if (url.includes('/supervisor/tasks')) return json([])
    if (url.includes('/analysis/runs') && (init?.method ?? 'GET') === 'POST') {
      return opts.runPost ?? json(RUN)
    }
    if (url.includes('/analysis/runs')) return json(opts.runs ?? [RUN])
    return json({})
  })
  vi.stubGlobal('fetch', mock)
  return { mock, calls }
}

beforeEach(() => {
  localStorage.clear()
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('AnalysisPage', () => {
  it('renders analysis runs with dataset, type, checksum and clean-row count', async () => {
    installFetch()
    render(
      <AppProvider>
        <AnalysisPage />
      </AppProvider>,
    )

    expect(await screen.findByText('survey.csv')).toBeInTheDocument()
    expect(screen.getByText('descriptive', { selector: 'code' })).toBeInTheDocument()
    expect(screen.getByText('pending')).toBeInTheDocument()
    // Checksum: first 16 chars + ellipsis (contract §11).
    expect(screen.getByText(/aabbccddeeff0011…/)).toBeInTheDocument()
    // Run id: first 8 chars.
    expect(screen.getByText(/run12345/)).toBeInTheDocument()
    expect(screen.getByText(/42 clean rows/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Run analysis/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Repro script/ })).toBeInTheDocument()
  })

  it('keeps the backend error visible when a run fails (Round 5h)', async () => {
    installFetch({
      runs: [],
      runPost: json({ detail: 'Only .csv datasets are accepted' }, 400),
    })
    const user = userEvent.setup()
    render(
      <AppProvider>
        <AnalysisPage />
        <ErrorProbe />
      </AppProvider>,
    )
    await screen.findByText('No analysis runs yet')

    const file = new File(['a,b\n1,2\n'], 'data.txt', { type: 'text/plain' })
    const input = screen.getByLabelText('Dataset (CSV)') as HTMLInputElement
    fireEvent.change(input, { target: { files: [file] } })

    const runBtn = screen.getByRole('button', { name: /Run analysis/ })
    await waitFor(() => expect(runBtn).not.toBeDisabled())
    await user.click(runBtn)

    // The error banner stays on screen; the page does not reload away.
    const probe = screen.getByTestId('error-probe')
    await waitFor(() =>
      expect(probe.textContent).toContain(
        'Backend POST /analysis/runs failed (400): Only .csv datasets are accepted',
      ),
    )
    expect(screen.getByRole('button', { name: /Run analysis/ })).toBeInTheDocument()
  })

  it('defaults the full_suite outcome to (auto-detect)', async () => {
    installFetch({ runs: [] })
    const user = userEvent.setup()
    render(
      <AppProvider>
        <AnalysisPage />
      </AppProvider>,
    )
    await screen.findByText('No analysis runs yet')

    const typeSelect = screen.getByLabelText('Analysis type') as HTMLSelectElement
    await user.selectOptions(typeSelect, 'full_suite')
    // With no file uploaded the outcome is a free-text input whose
    // placeholder names the auto-detect default.
    expect(
      screen.getByPlaceholderText(/\(auto-detect\) — or type an outcome column/),
    ).toBeInTheDocument()
  })
})
