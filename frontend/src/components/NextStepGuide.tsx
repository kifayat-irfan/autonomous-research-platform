/**
 * Guided next-step card — one per tab, shown at the top of every page
 * (wired into Layout, above the page content, so it is visible without
 * scrolling). It tells the non-technical client which pipeline step this
 * tab is, what to do here in one plain line, and where to go next.
 *
 * State-aware: it reads the active task from the store (like Wizard) so
 * a finished step reads as done and never asks to be redone. The guide
 * is on by default; "Hide guide" collapses it to a small "Show guide"
 * button, persisted in localStorage.
 *
 * `tab` / `task` props are overrides for tests — in the app both come
 * from the store (activeTab / activeTask).
 */
import { useState } from 'react'
import { ArrowRight, Eye, EyeOff } from 'lucide-react'
import { getNextStep } from '../lib/nextStep'
import { useApp } from '../lib/store'
import type { TabId, Task } from '../lib/types'
import { Button, Card, CardBody } from './ui'

const STORAGE_KEY = 'rp_next_step_guide'

export default function NextStepGuide({ tab, task }: { tab?: TabId; task?: Task | null }) {
  const { activeTab, activeTask, navigate } = useApp()
  const currentTab = tab ?? activeTab
  const currentTask = task !== undefined ? task : activeTask
  const [hidden, setHidden] = useState<boolean>(() => {
    try {
      return localStorage.getItem(STORAGE_KEY) === 'hidden'
    } catch {
      return false
    }
  })

  function setVisible(visible: boolean) {
    setHidden(!visible)
    try {
      localStorage.setItem(STORAGE_KEY, visible ? 'visible' : 'hidden')
    } catch {
      /* ignore */
    }
  }

  if (hidden) {
    return (
      <div className="flex justify-end">
        <Button variant="ghost" size="sm" onClick={() => setVisible(true)}>
          <Eye className="h-4 w-4" aria-hidden /> Show guide
        </Button>
      </div>
    )
  }

  const info = getNextStep(currentTab, currentTask)
  const nextTab = info.nextTab

  return (
    <Card>
      <CardBody>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-50">
              {info.heading}
            </h2>
            <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-300">{info.action}</p>
            {info.note && (
              <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">{info.note}</p>
            )}
          </div>
          <Button variant="ghost" size="sm" onClick={() => setVisible(false)}>
            <EyeOff className="h-4 w-4" aria-hidden /> Hide guide
          </Button>
        </div>
        {nextTab && info.buttonLabel && (
          <div className="mt-3">
            <Button variant="primary" onClick={() => navigate(nextTab)}>
              {info.buttonLabel}
              <ArrowRight className="h-4 w-4" aria-hidden />
            </Button>
          </div>
        )}
      </CardBody>
    </Card>
  )
}
