/**
 * Writing page tests (contract §12): happy-path manuscript rendering and
 * the Round 5h rule — a failed draft keeps its error visible instead of
 * reloading away. fetch is mocked; the page renders inside a real
 * <AppProvider>.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AppProvider, useApp } from '../lib/store'
import WritingPage from './Writing'

const PROJECT = { id: 'p1', name: 'Test Project', status: 'active' }

const MANUSCRIPT = {
  id: 'ms12345678-aaaa-bbbb-cccc-dddddddddddd',
  project_id: 'p1',
  task_id: null,
  protocol_id: null,
  title: 'Trust calibration in robotaxis',
  sections: {
    abstract: 'We study trust in robotaxis.',
    introduction: 'Autonomous vehicles are here.',
  },
  style_profile: {},
  evidence_map: [{ section: 'introduction', citation_labels: ['Smith 2024'] }],
  docx_path: null,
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

function installFetch(opts: {
  manuscripts?: unknown[]
  protocols?: unknown[]
  draftPost?: Response
  styleProfile?: unknown
} = {}) {
  const calls: { url: string; method: string }[] = []
  const mock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input)
    calls.push({ url, method: init?.method ?? 'GET' })
    if (url.includes('/health')) return json({ status: 'ok' })
    if (url.includes('/llm/status')) return json({ configured: false })
    if (url.includes('/writing/style-profile/')) {
      return json(
        opts.styleProfile ?? {
          project_id: 'p1',
          profile: null,
          version: 0,
          trigger: null,
          updated_at: null,
          n_papers: 0,
          n_approved_manuscripts: 0,
          n_texts: 0,
          history: [],
        },
      )
    }
    if (url.includes('/memory/projects') && url.includes('/decisions/latest')) {
      return json({ decision: null })
    }
    if (url.includes('/memory/projects')) return json([PROJECT])
    if (url.includes('/supervisor/tasks')) return json([])
    if (url.includes('/papers')) return json([])
    if (url.includes('/design/protocols')) return json(opts.protocols ?? [])
    if (url.includes('/writing/manuscripts') && (init?.method ?? 'GET') === 'POST') {
      return opts.draftPost ?? json(MANUSCRIPT)
    }
    if (url.includes('/writing/manuscripts')) return json(opts.manuscripts ?? [MANUSCRIPT])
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

describe('WritingPage', () => {
  it('renders manuscripts with title, approval badge and section expanders', async () => {
    installFetch()
    render(
      <AppProvider>
        <WritingPage />
      </AppProvider>,
    )

    expect(await screen.findByText('Trust calibration in robotaxis')).toBeInTheDocument()
    expect(screen.getByText('pending')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Draft manuscript/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Export \.docx/ })).toBeInTheDocument()

    // Section expander reveals the markdown text.
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: /Abstract/ }))
    expect(screen.getByText('We study trust in robotaxis.')).toBeInTheDocument()

    // Style profile panel is present (no profile saved yet).
    expect(screen.getByText('No style profile saved for this project yet — build one below.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Rebuild from papers \+ approved manuscripts/ })).toBeInTheDocument()
  })

  it('renders the learned style profile with version and history (Round 5k)', async () => {
    installFetch({
      styleProfile: {
        project_id: 'p1',
        profile: {
          n_texts: 3,
          avg_sentence_length_words: 13.6,
          avg_paragraph_length_sentences: 4.2,
          avg_word_length_chars: 5.1,
          passive_constructions_per_1000w: 7.0,
          hedging_per_1000w: 4.4,
          first_person_per_1000w: 2.6,
          favored_connectors: { however: 12, moreover: 8 },
          method: 'Counts from 3 text(s).',
        },
        version: 2,
        trigger: 'paper_add',
        updated_at: '2026-12-06T08:00:00Z',
        n_papers: 9,
        n_approved_manuscripts: 1,
        n_texts: 3,
        history: [
          {
            version: 2,
            trigger: 'paper_add',
            created_at: '2026-12-06T08:00:00Z',
            avg_sentence_length_words: 13.6,
            passive_constructions_per_1000w: 7.0,
            hedging_per_1000w: 4.4,
            first_person_per_1000w: 2.6,
            favored_connectors: {},
            n_papers: 9,
            n_approved_manuscripts: 1,
            n_texts: 3,
          },
          {
            version: 1,
            trigger: 'manual',
            created_at: '2026-12-05T10:00:00Z',
            avg_sentence_length_words: 15.1,
            passive_constructions_per_1000w: 5.0,
            hedging_per_1000w: 3.0,
            first_person_per_1000w: 1.0,
            favored_connectors: {},
            n_papers: 2,
            n_approved_manuscripts: 0,
            n_texts: 1,
          },
        ],
      },
    })
    render(
      <AppProvider>
        <WritingPage />
      </AppProvider>,
    )

    expect(await screen.findByText(/Current profile \(v2\)/)).toBeInTheDocument()
    // Trigger shows in the version line and in the v2 history row.
    expect(screen.getAllByText('paper_add')).toHaveLength(2)
    expect(screen.getByText('Version history (2 versions)')).toBeInTheDocument()
    expect(screen.getByText('however (12), moreover (8)')).toBeInTheDocument()
  })

  it('keeps the backend error visible when drafting fails (Round 5h)', async () => {
    installFetch({
      manuscripts: [],
      draftPost: json({ detail: 'No analysis runs approved yet — approve at least one run first.' }, 400),
    })
    const user = userEvent.setup()
    render(
      <AppProvider>
        <WritingPage />
        <ErrorProbe />
      </AppProvider>,
    )
    await screen.findByText('No manuscripts yet')

    await user.click(screen.getByRole('button', { name: /Draft manuscript/ }))

    const probe = screen.getByTestId('error-probe')
    await waitFor(() =>
      expect(probe.textContent).toContain(
        'Backend POST /writing/manuscripts failed (400): No analysis runs approved yet',
      ),
    )
    // Page is still there — no reload/redirect after the failure.
    expect(screen.getByRole('button', { name: /Draft manuscript/ })).toBeInTheDocument()
  })
})
