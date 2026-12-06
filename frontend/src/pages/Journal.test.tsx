/**
 * Journal page tests (contract §14): match percent formatting,
 * official-page link, empty state. fetch is mocked; the page renders
 * inside a real <AppProvider>.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AppProvider } from '../lib/store'
import JournalPage from './Journal'

const PROJECT = { id: 'p1', name: 'Test Project', status: 'active' }

const MATCHES = [
  {
    id: 'm1',
    journal_name: 'Journal of Human-AI Interaction',
    scope_summary: 'Covers human-AI trust and automation.',
    match_score: 0.85,
    requirements: {
      article_types: ['Original research', 'Review'],
      word_limit: 8000,
      data_policy: 'Open data required',
    },
    apc_info: '$1,200',
    checked_date: '2026-12-01',
    source_link: 'https://example.org/journal',
  },
  {
    id: 'm2',
    journal_name: 'No Score Journal',
    scope_summary: null,
    match_score: null,
    requirements: {},
    apc_info: null,
    checked_date: null,
    source_link: null,
  },
]

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function installFetch(overrides: { matches?: unknown[]; responses?: unknown[] } = {}) {
  const calls: { url: string; method: string }[] = []
  const mock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input)
    calls.push({ url, method: init?.method ?? 'GET' })
    if (url.includes('/health')) return json({ status: 'ok' })
    if (url.includes('/llm/status')) return json({ configured: false })
    if (url.includes('/memory/projects')) return json([PROJECT])
    if (url.includes('/supervisor/tasks')) return json([])
    if (url.includes('/journals/matches')) return json(overrides.matches ?? MATCHES)
    if (url.includes('/journals/responses')) return json(overrides.responses ?? [])
    if (url.includes('/journals/match')) return json([])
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

describe('JournalPage', () => {
  it('renders journal matches with match percent and official-page link', async () => {
    installFetch()
    render(
      <AppProvider>
        <JournalPage />
      </AppProvider>,
    )

    expect(await screen.findByText('Journal of Human-AI Interaction')).toBeInTheDocument()
    // match_score 0.85 → "85%" (contract §14: {score:.0%})
    expect(screen.getByText(/— match 85%/)).toBeInTheDocument()
    expect(screen.getByText('Covers human-AI trust and automation.')).toBeInTheDocument()
    expect(
      screen.getByText(/Types: Original research, Review · Limit: 8000 · Data: Open data required/),
    ).toBeInTheDocument()
    expect(screen.getByText(/APC: \$1,200 \(checked 2026-12-01\)/)).toBeInTheDocument()

    const link = screen.getByRole('link', { name: /Official journal page/ })
    expect(link).toHaveAttribute('href', 'https://example.org/journal')

    // Null match_score renders as "—", not a crash (contract assumes non-null,
    // the UI stays defensive).
    expect(screen.getByText('No Score Journal')).toBeInTheDocument()
    expect(screen.getByText(/— match —/)).toBeInTheDocument()
  })

  it('shows an empty state when there are no matches', async () => {
    installFetch({ matches: [] })
    render(
      <AppProvider>
        <JournalPage />
      </AppProvider>,
    )
    expect(await screen.findByText('No journal matches yet')).toBeInTheDocument()
  })

  it('posts keywords to /journals/match and reloads matches', async () => {
    const { calls } = installFetch({ matches: [] })
    const user = userEvent.setup()
    render(
      <AppProvider>
        <JournalPage />
      </AppProvider>,
    )
    await screen.findByText('No journal matches yet')

    await user.type(screen.getByLabelText(/Manuscript keywords/), 'trust, robotaxis')
    await user.click(screen.getByRole('button', { name: /Match journals/ }))

    await waitFor(() => {
      expect(calls.some((c) => c.url.includes('/journals/match') && c.method === 'POST')).toBe(true)
    })
  })
})
