/**
 * Chatbot tests (contract §3): the screenshot method label under each
 * answer — OCR fallback with the vision failure reason, and the
 * SenseNova-vision case. fetch is mocked; the component renders inside
 * a real <AppProvider>.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AppProvider } from '../lib/store'
import Chatbot from '../components/Chatbot'

const PROJECT = { id: 'p1', name: 'Test Project', status: 'active' }

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function installFetch(chatImageAnswer: Record<string, unknown>) {
  const calls: { url: string; method: string }[] = []
  const mock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input)
    calls.push({ url, method: init?.method ?? 'GET' })
    if (url.includes('/health')) return json({ status: 'ok' })
    if (url.includes('/llm/status')) return json({ configured: false })
    if (url.includes('/memory/projects')) return json([PROJECT])
    if (url.includes('/supervisor/tasks')) return json([])
    if (url.includes('/assistant/chat-image')) return json(chatImageAnswer)
    if (url.includes('/assistant/chat')) return json({ answer: 'hi', provenance: 'template', sources: [] })
    return json({})
  })
  vi.stubGlobal('fetch', mock)
  return { mock, calls }
}

async function askWithScreenshot() {
  const user = userEvent.setup()
  render(
    <AppProvider>
      <Chatbot />
    </AppProvider>,
  )
  await user.click(screen.getByRole('button', { name: 'Ask the assistant' }))
  const file = new File(['fake-png-bytes'], 'shot.png', { type: 'image/png' })
  const input = screen.getByLabelText('Screenshot (optional)') as HTMLInputElement
  fireEvent.change(input, { target: { files: [file] } })
  await user.type(screen.getByLabelText('Your question'), 'What does this screenshot show?')
  await user.click(screen.getByRole('button', { name: 'Ask' }))
}

beforeEach(() => {
  localStorage.clear()
  // jsdom has no URL.createObjectURL; Chatbot previews the screenshot with it.
  URL.createObjectURL = vi.fn(() => 'blob:fake-screenshot') as unknown as typeof URL.createObjectURL
  URL.revokeObjectURL = vi.fn() as unknown as typeof URL.revokeObjectURL
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('Chatbot screenshot method labels', () => {
  it('shows the OCR label and vision failure line when vision falls back to OCR', async () => {
    installFetch({
      answer: 'The screenshot shows the Analysis tab.',
      provenance: 'llm',
      sources: ['docs — analysis'],
      screenshot_method: 'ocr',
      vision_error: 'LLM key not configured — vision skipped',
      screenshot_text: 'Analysis tab with a CSV upload button',
    })
    await askWithScreenshot()

    expect(await screen.findByText(/Screenshot read via: OCR \(Tesseract — on this PC\)/)).toBeInTheDocument()
    expect(
      screen.getByText('Vision failed: LLM key not configured — vision skipped — fell back to OCR'),
    ).toBeInTheDocument()
    expect(screen.getByText('The screenshot shows the Analysis tab.')).toBeInTheDocument()
    // Screenshot text expander is present.
    expect(screen.getByText('📝 What the screenshot showed')).toBeInTheDocument()
  })

  it('shows the SenseNova vision label when vision succeeds', async () => {
    installFetch({
      answer: 'The screenshot shows the Writing tab.',
      provenance: 'llm',
      sources: [],
      screenshot_method: 'sensenova-vision',
      vision_error: null,
      screenshot_text: 'Writing tab with a manuscript draft',
    })
    await askWithScreenshot()

    expect(await screen.findByText(/Screenshot read via: SenseNova vision/)).toBeInTheDocument()
    expect(screen.queryByText(/Vision failed/)).not.toBeInTheDocument()
    expect(screen.getByText('The screenshot shows the Writing tab.')).toBeInTheDocument()
  })
})
