/**
 * Intel page tests (contract §15). fetch is stubbed at the global
 * level so the real lib/api.ts runs; the store's boot calls are
 * answered by the default handler.
 */
import type { ReactElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AppProvider, useApp } from '../lib/store'
import IntelPage from './Intel'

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

const watch1 = {
  id: 'w1',
  project_id: 'p1',
  name: 'Robotaxis watch',
  query: 'trust robotaxis',
  sources: ['semantic_scholar', 'pubmed'],
  schedule: 'daily',
  last_run: null,
}

const alert1 = {
  id: 'a1',
  project_id: 'p1',
  watch_id: 'w1',
  alert_type: 'new_paper',
  title: 'New paper on trust',
  reason: 'Matches watch query',
  relevance_score: 0.9,
  source_link: 'https://example.com/paper1',
  acknowledged: false,
}

const alert2 = {
  id: 'a2',
  project_id: 'p1',
  watch_id: 'w1',
  alert_type: 'novelty_challenge',
  title: 'Second alert: prior art found',
  reason: 'A new paper challenges the gap.',
  relevance_score: 0.7,
  source_link: 'https://example.com/paper2',
  acknowledged: false,
}

function happyHandler() {
  let watches = [watch1]
  let alerts = [alert1]
  return (url: string, init?: RequestInit) => {
    if (url.includes('/api/intelligence/watches/w1/run')) {
      alerts = [...alerts, alert2]
      return json({ watch_id: 'w1', new_papers: 2, alerts: [alert2] })
    }
    if (url.includes('/api/intelligence/watches') && init?.method === 'POST') {
      const created = {
        id: 'w2',
        project_id: 'p1',
        name: 'New watch',
        query: 'trust in drones',
        sources: ['semantic_scholar'],
        schedule: 'daily',
        last_run: null,
      }
      watches = [...watches, created]
      return json(created)
    }
    if (url.includes('/api/intelligence/watches')) return json(watches)
    if (url.includes('/api/intelligence/alerts/a1/acknowledge')) {
      alerts = alerts.filter((a) => a.id !== 'a1')
      return json({ alert_id: 'a1', acknowledged: true })
    }
    if (url.includes('/api/intelligence/alerts')) {
      // acknowledged=true returns only acknowledged alerts (none here).
      if (url.includes('acknowledged=true')) return json([])
      return json(alerts)
    }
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

describe('IntelPage', () => {
  it('creates a watch and runs it, surfacing new alerts', async () => {
    installFetch(happyHandler())
    const user = userEvent.setup()
    renderPage(<IntelPage />)

    await screen.findByText(/Robotaxis watch/)
    await screen.findByText(/New paper on trust/)

    await user.click(screen.getByRole('button', { name: /New watch/ }))
    await user.type(screen.getByLabelText(/Watch name/), 'New watch')
    await user.type(screen.getByLabelText(/Query/), 'trust in drones')
    await user.click(screen.getByRole('button', { name: 'Create' }))
    await screen.findByText(/New watch ·/)

    const runButtons = screen.getAllByRole('button', { name: '▶ Run' })
    await user.click(runButtons[0])
    await screen.findByText(/Second alert: prior art found/)
    expect(screen.getByText(/Second alert: prior art found/)).toBeInTheDocument()
  })

  it('acknowledging an alert removes it from the unacknowledged list', async () => {
    installFetch(happyHandler())
    const user = userEvent.setup()
    renderPage(<IntelPage />)

    await screen.findByText(/New paper on trust/)
    await user.click(screen.getByRole('button', { name: /Acknowledge/ }))
    await screen.findByText('No alerts.')
    expect(screen.queryByText(/New paper on trust/)).not.toBeInTheDocument()
  })

  it('shows only acknowledged alerts when the checkbox is checked', async () => {
    installFetch(happyHandler())
    const user = userEvent.setup()
    renderPage(<IntelPage />)

    await screen.findByText(/New paper on trust/)
    await user.click(screen.getByLabelText('Show acknowledged'))
    await screen.findByText('No alerts.')
    expect(screen.queryByText(/New paper on trust/)).not.toBeInTheDocument()
  })

  it('a failed watch creation shows the backend detail and keeps existing watches', async () => {
    installFetch((url: string, init?: RequestInit) => {
      if (url.includes('/api/intelligence/watches') && init?.method === 'POST')
        return json({ detail: 'Watch name already exists' }, 400)
      return happyHandler()(url, init)
    })
    const user = userEvent.setup()
    renderPage(<IntelPage />)

    await screen.findByText(/Robotaxis watch/)
    await user.click(screen.getByRole('button', { name: /New watch/ }))
    await user.type(screen.getByLabelText(/Watch name/), 'Robotaxis watch')
    await user.type(screen.getByLabelText(/Query/), 'trust robotaxis')
    await user.click(screen.getByRole('button', { name: 'Create' }))

    await screen.findByText(
      'Backend POST /intelligence/watches failed (400): Watch name already exists',
    )
    expect(screen.getByText(/Robotaxis watch/)).toBeInTheDocument()
  })
})
