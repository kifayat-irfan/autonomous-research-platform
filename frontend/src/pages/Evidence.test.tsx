/**
 * Evidence page tests (contract §6). fetch is stubbed at the global
 * level so the real lib/api.ts runs; the store's boot calls are
 * answered by the default handler.
 */
import type { ReactElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AppProvider, useApp } from '../lib/store'
import EvidencePage from './Evidence'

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

const paper = {
  id: 'paper-1',
  title: 'Trust in Robotaxis: A Study of Human-AI Interaction',
  authors: ['A. One'],
  journal: 'JAI',
  pub_year: 2024,
  status: 'pdf_acquired',
  source_api: 'semantic_scholar',
  source_link: 'https://example.com/paper1',
  project_id: 'p1',
}

const evidenceItem = {
  id: 'ev-1',
  paper_id: 'paper-1',
  claim_text: 'Trust rises with transparency.',
  method: 'survey of 250 riders',
  sample_size: '250',
  page_number: 3,
  paragraph_quote: 'Participants reported higher trust when the system explained itself.',
  source_url: 'https://example.com/paper1',
  verification_state: 'unverified',
}

function happyHandler() {
  let evidence = [evidenceItem]
  return (url: string) => {
    if (url.includes('/api/papers')) return json([paper])
    if (url.includes('/api/extraction/papers/paper-1/parse'))
      return json({
        paper_id: 'paper-1',
        pages: 4,
        passages_indexed: 20,
        skipped_pages: 0,
        status: 'full_text_parsed',
      })
    if (url.includes('/api/extraction/papers/paper-1/extract'))
      return json({
        paper_id: 'paper-1',
        query: 'What sample sizes were used?',
        objective: {
          text: 'Measure trust in robotaxis.',
          page_number: 1,
          source_doi_or_url: 'https://example.com/paper1',
        },
        methodology: {
          text: 'Online survey of riders.',
          page_number: 2,
          source_doi_or_url: 'https://example.com/paper1',
        },
        sample_size: 'n=250',
        key_findings: [
          {
            claim_text: 'Trust rises with transparency.',
            page_number: 3,
            source_doi_or_url: 'https://example.com/paper1',
          },
        ],
        direct_quote: {
          paragraph_quote: 'Trust is earned through explanation.',
          page_number: 3,
          source_doi_or_url: 'https://example.com/paper1',
        },
        extraction_method: 'heuristic_rule_based_v1',
        verification_state: 'machine_extracted',
      })
    if (url.includes('/api/extraction/evidence/bulk-verify')) {
      evidence = [{ ...evidenceItem, verification_state: 'verified' }]
      return json({ updated: 1, state: 'verified' })
    }
    if (url.includes('/api/extraction/evidence')) return json(evidence)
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

describe('EvidencePage', () => {
  it('parse then extract renders the structured extract and bulk verify works', async () => {
    installFetch(happyHandler())
    const user = userEvent.setup()
    renderPage(<EvidencePage />)

    await screen.findByText(/Trust in Robotaxis/)
    // Saved evidence loads with the paper.
    await screen.findByText('Trust rises with transparency.')

    await user.click(screen.getByRole('button', { name: /Parse PDF/ }))
    await screen.findByPlaceholderText('e.g. What sample sizes were used?')

    await user.type(
      screen.getByPlaceholderText('e.g. What sample sizes were used?'),
      'What sample sizes were used?',
    )
    await user.click(screen.getByRole('button', { name: /Extract evidence/ }))

    await screen.findByText('Measure trust in robotaxis.')
    expect(screen.getByText('n=250')).toBeInTheDocument()
    expect(screen.getByText('Trust is earned through explanation.')).toBeInTheDocument()
    expect(screen.getByText(/heuristic_rule_based_v1/)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /Verify all 1 unverified/ }))
    await screen.findByText(/1 verified/)
    expect(screen.queryByRole('button', { name: /Verify all/ })).not.toBeInTheDocument()
  })

  it('a failed parse shows the backend detail and keeps the parse button', async () => {
    installFetch((url: string) => {
      if (url.includes('/api/papers')) return json([paper])
      if (url.includes('/api/extraction/papers/paper-1/parse'))
        return json(
          { detail: 'Paper has no PDF yet (status=metadata_only). Upload one first.' },
          409,
        )
      if (url.includes('/api/extraction/evidence')) return json([])
      return undefined
    })
    const user = userEvent.setup()
    renderPage(<EvidencePage />)

    await screen.findByRole('button', { name: /Parse PDF/ })
    await user.click(screen.getByRole('button', { name: /Parse PDF/ }))

    await screen.findByText(
      'Backend POST /extraction/papers/paper-1/parse failed (409): Paper has no PDF yet (status=metadata_only). Upload one first.',
    )
    // The parse action is still available after the failure.
    expect(screen.getByRole('button', { name: /Parse PDF/ })).toBeInTheDocument()
  })
})
