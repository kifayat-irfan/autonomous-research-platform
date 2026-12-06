/**
 * Discovery page tests (contract §5). fetch is stubbed at the global
 * level so the real lib/api.ts runs; the store's boot calls
 * (/health, /llm/status, /memory/projects, /supervisor/tasks) are
 * answered by the default handler.
 */
import type { ReactElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AppProvider, useApp } from '../lib/store'
import DiscoveryPage from './Discovery'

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

/** Renders the store's persistent error stack so tests can see banners. */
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

const paper1 = {
  id: 'paper-1',
  title: 'Trust in Robotaxis',
  authors: ['A. One', 'B. Two'],
  journal: 'JAI',
  pub_year: 2024,
  abstract: 'An abstract about trust.',
  status: 'metadata_only',
  source_api: 'semantic_scholar',
  source_link: 'https://example.com/paper1',
  oa_url: 'https://example.com/paper1.pdf',
  doi: '10.1234/abc',
  project_id: 'p1',
}

const paper2 = {
  id: 'paper-2',
  title: 'Bank Paper',
  authors: ['C. Three'],
  journal: 'Nature',
  pub_year: 2023,
  status: 'pdf_acquired',
  source_api: 'pubmed',
  source_link: 'https://example.com/paper2',
  pdf_path: '/data/papers/bank.pdf',
  project_id: 'p1',
}

function searchHandler() {
  return (url: string, init?: RequestInit) => {
    if (url.includes('/api/discovery/search')) {
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) : {}
      if (body.query === 'fail') return json({ detail: 'Search backend exploded' }, 400)
      return json({
        query: body.query,
        sources: body.sources ?? [],
        count: 2,
        need_upload: 1,
        papers: [paper1, paper2],
      })
    }
    if (url.includes('/api/discovery/papers/paper-1/download'))
      return json({ ...paper1, status: 'pdf_acquired', pdf_path: '/data/papers/paper1.pdf' })
    if (url.includes('/api/discovery/papers')) return json([paper2])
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

describe('DiscoveryPage', () => {
  it('search renders result cards and OA download marks the PDF ready', async () => {
    installFetch(searchHandler())
    const user = userEvent.setup()
    renderPage(<DiscoveryPage />)

    // Bank list loads from the store boot.
    await screen.findByText('Bank Paper')

    await user.type(
      screen.getByPlaceholderText('e.g. human-AI trust in autonomous vehicles'),
      'trust',
    )
    await user.click(screen.getByRole('button', { name: '🔎 Search' }))

    await screen.findByText('Trust in Robotaxis')
    expect(screen.getByText(/need PDF upload/)).toBeInTheDocument()
    expect(screen.getByText('10.1234/abc')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '⬇ Try OA download' }))
    await screen.findByText('paper1.pdf')
  })

  it('a failed search shows the backend detail and does not clear previous results', async () => {
    installFetch(searchHandler())
    const user = userEvent.setup()
    renderPage(<DiscoveryPage />)

    const queryInput = screen.getByPlaceholderText(
      'e.g. human-AI trust in autonomous vehicles',
    )
    await user.type(queryInput, 'trust')
    await user.click(screen.getByRole('button', { name: '🔎 Search' }))
    await screen.findByText('Trust in Robotaxis')

    await user.clear(queryInput)
    await user.type(queryInput, 'fail')
    await user.click(screen.getByRole('button', { name: '🔎 Search' }))

    await screen.findByText(
      'Backend POST /discovery/search failed (400): Search backend exploded',
    )
    // Previous results stay on screen after the failed call.
    expect(screen.getByText('Trust in Robotaxis')).toBeInTheDocument()
  })
})
