/**
 * Protocols page tests (mocked fetch): happy-path render of protocols with
 * measurement model and ethics checklist, and the Round 5h rule — a failed
 * protocol review keeps its error visible and does NOT clear the protocol.
 */
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import ProtocolsPage from './Protocols'
import { AppProvider, useApp } from '../lib/store'
import type { Project, Protocol, Task } from '../lib/types'

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

const PROJECTS: Project[] = [
  { id: 'proj-1', name: 'Mobility Research', description: null, keywords: null, status: 'active' },
]

function makeProtocol(overrides: Partial<Protocol> = {}): Protocol {
  return {
    id: 'proto-00000001',
    project_id: 'proj-1',
    task_id: null,
    gap_id: 'gap-00000001',
    design_type: 'survey',
    title: 'Trust calibration in robotaxis: a survey study',
    research_questions: ['Does trust change over repeated rides?'],
    hypotheses: ['Trust increases with ride count.'],
    sections: {
      participants: '200 licensed drivers.',
      procedure: ['Recruit', 'Survey', 'Analyse'],
    },
    measurement_model: [
      {
        construct: 'Trust',
        scale_name: 'Trust in Automation Scale',
        provenance: 'validated',
        citation: 'Jian et al. (2000)',
        source_link: 'https://example.org/scale',
        usage_note: 'Use the 12-item version.',
      },
      {
        construct: 'Perceived risk',
        scale_name: 'Risk Perception Items',
        provenance: 'proposed',
        citation: null,
        source_link: null,
        usage_note: null,
      },
    ],
    ethics_checklist: [
      { item: 'Informed consent obtained', detail: 'Written consent before the survey.' },
      { item: 'HUMAN APPROVAL required for deception', detail: 'No deception planned.' },
    ],
    approval_checkpoint: { required: true, message: 'Ethics board sign-off required.' },
    approval_status: 'pending',
    researcher_note: null,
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
    status: 'needs_protocol_approval',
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
      <ProtocolsPage />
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
    if (u.pathname === '/api/design/protocols' && method === 'GET') return json([makeProtocol()])
    if (u.pathname === '/api/design/protocols/proto-00000001/review' && method === 'POST') {
      if (reviewShouldFail) {
        return json({ detail: 'Protocol already reviewed.' }, 400)
      }
      return json(makeProtocol({ approval_status: 'approved' }))
    }
    throw new Error(`unexpected fetch ${method} ${u.pathname}`)
  })
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('Protocols page', () => {
  it('renders protocols with measurement model, ethics and checkpoint', async () => {
    const user = userEvent.setup()
    renderPage()

    expect(
      await screen.findByText('Trust calibration in robotaxis: a survey study'),
    ).toBeInTheDocument()
    expect(screen.getByText('survey')).toBeInTheDocument()
    expect(screen.getByText(/approval: pending/)).toBeInTheDocument()
    expect(screen.getByText(/Active task:/)).toBeInTheDocument()

    // Research questions & hypotheses.
    await user.click(screen.getByRole('button', { name: 'Research questions & hypotheses' }))
    expect(screen.getByText(/Does trust change over repeated rides/)).toBeInTheDocument()
    expect(screen.getByText(/Trust increases with ride count/)).toBeInTheDocument()

    // Protocol sections, with _ → space title-casing.
    await user.click(screen.getByRole('button', { name: 'Protocol sections' }))
    expect(screen.getByText('Participants')).toBeInTheDocument()
    expect(screen.getByText(/200 licensed drivers/)).toBeInTheDocument()
    expect(screen.getByText('Procedure')).toBeInTheDocument()

    // Measurement model: validated vs proposed.
    await user.click(screen.getByRole('button', { name: /Measurement model \(2\)/ }))
    expect(screen.getByText('Trust')).toBeInTheDocument()
    expect(screen.getByText(/🟢 validated/)).toBeInTheDocument()
    expect(screen.getByText(/PROPOSED — NOT validated/)).toBeInTheDocument()
    expect(screen.getByText(/Newly written items — pilot and validate before use/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Original scale source/ })).toHaveAttribute(
      'href',
      'https://example.org/scale',
    )

    // Ethics checklist: HUMAN APPROVAL rows render as errors.
    await user.click(screen.getByRole('button', { name: /Ethics checklist \(2\)/ }))
    expect(screen.getByText(/HUMAN APPROVAL required for deception/)).toBeInTheDocument()
    expect(screen.getByText(/Informed consent obtained/)).toBeInTheDocument()

    // Approval checkpoint warning.
    expect(screen.getByText(/Ethics board sign-off required/)).toBeInTheDocument()

    // Regenerate expander is offered for pending protocols.
    await user.click(screen.getByRole('button', { name: /Regenerate protocol/ }))
    expect(
      screen.getByLabelText(/Constructs \(comma-separated, optional\)/),
    ).toBeInTheDocument()

    // Task-linked advance section.
    expect(screen.getByRole('button', { name: /Advance to audit/ })).toBeInTheDocument()
  })

  it('keeps a failed protocol-review error visible and does NOT clear the protocol', async () => {
    const user = userEvent.setup()
    reviewShouldFail = true
    renderPage()
    await screen.findByText('Trust calibration in robotaxis: a survey study')

    await user.click(screen.getByRole('button', { name: 'Approve' }))

    const banner = await screen.findByText(
      /Backend POST \/design\/protocols\/proto-00000001\/review failed \(400\): Protocol already reviewed/,
    )
    expect(banner).toBeInTheDocument()
    // The protocol list was NOT refreshed (only the mount GET happened).
    expect(
      calls.filter((c) => c.method === 'GET' && c.path.startsWith('/api/design/protocols'))
        .length,
    ).toBe(1)
    // The protocol is still there, still pending.
    expect(screen.getByText('Trust calibration in robotaxis: a survey study')).toBeInTheDocument()
    expect(screen.getByText(/approval: pending/)).toBeInTheDocument()
  })
})
