/**
 * Audit page tests (contract §10). fetch is stubbed at the global
 * level so the real lib/api.ts runs; the store's boot calls are
 * answered by the default handler.
 */
import type { ReactElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AppProvider, useApp } from '../lib/store'
import AuditPage from './Audit'

function json(data: unknown, status = 200): Response {
  const body = JSON.stringify(data)
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: 'OK',
    text: async () => body,
  } as unknown as Response
}

type Handler = (url: string, init?: RequestInit) => Response | undefined

function installFetch(handler: Handler) {
  const fetchMock = vi.fn(async (input: string | URL, init?: RequestInit) => {
    const url = String(input)
    const res = handler(url, init)
    if (res) return res
    if (url.includes('/api/health')) return json({ status: 'ok' })
    if (url.includes('/api/llm/status')) return json({ configured: false })
    if (url.includes('/api/memory/projects'))
      return json([{ id: 'p1', name: 'Test Project', status: 'active' }])
    if (url.includes('/api/supervisor/tasks')) return json([])
    return json([])
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

function ErrorList() {
  const { errors } = useApp()
  return (
    <div data-testid="error-list">
      {errors.map((e) => (
        <div key={e.id} role="alert">
          {e.message}
        </div>
      ))}
    </div>
  )
}

function renderPage(ui: ReactElement) {
  return render(
    <AppProvider>
      <ErrorList />
      {ui}
    </AppProvider>,
  )
}

const report = {
  id: 'rep-1',
  project_id: 'p1',
  overall_status: 'blocked',
  summary: {
    flags_high: 1,
    flags_medium: 2,
    flags_low: 0,
    papers_audited: 3,
    evidence_unverified: 1,
  },
  flags: [
    {
      id: 'flag-1',
      severity: 'high',
      category: 'sample_size',
      claim_text: 'Sample size mismatch',
      expected: '250',
      found: '200',
      passage_text: 'We recruited 200 participants.',
      page_number: 2,
      source_link: 'https://example.com/paper1',
      status: 'open',
    },
  ],
}

const paper = {
  id: 'paper-1',
  title: 'Trust in Robotaxis: A Study of Human-AI Interaction',
  authors: ['A. One'],
  status: 'full_text_parsed',
  project_id: 'p1',
}

function baseHandler() {
  return (url: string, init?: RequestInit) => {
    if (url.includes('/api/audit/reports') && init?.method === 'POST')
      return json({
        id: 'rep-2',
        project_id: 'p1',
        overall_status: 'pass',
        summary: { flags_high: 0, flags_medium: 0, flags_low: 0, papers_audited: 3, evidence_unverified: 0 },
        flags: [],
      })
    if (url.includes('/api/audit/reports')) return json([report])
    if (url.includes('/api/audit/flags/flag-1/resolve'))
      return json({ flag_id: 'flag-1', status: 'resolved' })
    if (url.includes('/api/audit/numerics'))
      return json({
        checked: 1,
        matched: 0,
        flags: [
          {
            severity: 'high',
            category: 'sample_size',
            claim_text: 'Reported 250 but evidence says 200',
          },
        ],
      })
    if (url.includes('/api/extraction/evidence'))
      return json([
        {
          id: 'ev-1',
          paper_id: 'paper-1',
          claim_text: 'Sample was 250.',
          sample_size: '250',
          paragraph_quote: 'Sample was 250.',
          page_number: 1,
          source_url: 'https://example.com/paper1',
          verification_state: 'verified',
        },
      ])
    if (url.includes('/api/papers')) return json([paper])
    return undefined
  }
}

beforeEach(() => {
  localStorage.clear()
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('AuditPage', () => {
  it('renders a blocked report with metrics and flags; resolving a flag updates it', async () => {
    installFetch(baseHandler())
    const user = userEvent.setup()
    renderPage(<AuditPage />)

    await screen.findByText(/BLOCKED — resolve high-severity flags/)
    expect(screen.getByText('Sample size mismatch')).toBeInTheDocument()
    expect(screen.getByText('Expected: 250')).toBeInTheDocument()
    expect(screen.getByText('We recruited 200 participants.')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /Mark resolved/ }))
    await screen.findByText('resolved')
    expect(screen.queryByRole('button', { name: /Mark resolved/ })).not.toBeInTheDocument()

    // Running a new audit prepends a fresh report.
    await user.click(screen.getByRole('button', { name: /Run full audit/ }))
    await screen.findByText('pass')
    expect(screen.getAllByText(/Papers audited:/)).toHaveLength(2)
  })

  it('a failed audit run shows the backend detail and keeps existing reports', async () => {
    installFetch((url: string, init?: RequestInit) => {
      if (url.includes('/api/audit/reports') && init?.method === 'POST')
        return json({ detail: 'Audit crashed on bad input' }, 400)
      return baseHandler()(url, init)
    })
    const user = userEvent.setup()
    renderPage(<AuditPage />)

    await screen.findByText('Sample size mismatch')
    await user.click(screen.getByRole('button', { name: /Run full audit/ }))

    await screen.findByText(
      'Backend POST /audit/reports failed (400): Audit crashed on bad input',
    )
    expect(screen.getByText('Sample size mismatch')).toBeInTheDocument()
  })

  it('numerical check shows checked/matched and flags', async () => {
    installFetch(baseHandler())
    const user = userEvent.setup()
    renderPage(<AuditPage />)

    await screen.findByText('Sample size mismatch')

    await user.type(screen.getByLabelText('Label'), 'Study 1 sample')
    await user.type(screen.getByLabelText('Metric'), 'sample size n')
    await user.type(screen.getByLabelText(/Reported value/), '250')
    await user.type(screen.getByLabelText('Location'), 'Table 2')
    await user.click(screen.getByRole('button', { name: 'Check against extraction' }))

    await screen.findByText(/Reported 250 but evidence says 200/)
    expect(screen.getByText(/matched/)).toBeInTheDocument()
  })
})
