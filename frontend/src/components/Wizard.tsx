/**
 * Guided pipeline wizard — the step-by-step view for the non-technical
 * client. The task's current status drives which step is active
 * (contract §16). Each step explains in plain language what it does
 * and what the user must do next; clicking a step opens its tab.
 */
import { Check, ChevronRight } from 'lucide-react'
import { PIPELINE_STEPS, statusToStepIndex } from '../lib/phases'
import { useApp } from '../lib/store'
import type { Task } from '../lib/types'
import { Card, CardBody, Progress } from './ui'

export default function Wizard({ task, allDone = false }: { task: Task | null; allDone?: boolean }) {
  const { navigate } = useApp()

  if (!task) {
    return (
      <Card>
        <CardBody>
          <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-50">
            Your research, step by step
          </h2>
          <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
            No active task yet. Start one from the Tasks tab — the wizard will guide you through
            each step, one at a time.
          </p>
        </CardBody>
      </Card>
    )
  }

  const current = allDone ? PIPELINE_STEPS.length : statusToStepIndex(task.status)
  const pct = allDone ? 100 : current < 0 ? 0 : Math.round(((current + 1) / PIPELINE_STEPS.length) * 100)
  const currentStep = !allDone && current >= 0 ? PIPELINE_STEPS[current] : null

  return (
    <Card>
      <CardBody>
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-50">
            {allDone ? '🎉 Pipeline complete — task verified' : `Step ${current >= 0 ? current + 1 : '–'} of ${PIPELINE_STEPS.length}: ${currentStep?.label ?? 'Waiting'}`}
          </h2>
          <span className="text-sm text-zinc-500 dark:text-zinc-400">
            {task.query.length > 70 ? `${task.query.slice(0, 70)}…` : task.query}
          </span>
        </div>
        <Progress value={pct} className="mt-3" />
        <ol className="mt-4 flex flex-wrap gap-1.5" aria-label="Pipeline steps">
          {PIPELINE_STEPS.map((step, i) => {
            const done = allDone || i < current
            const isCurrent = !allDone && i === current
            return (
              <li key={step.id}>
                <button
                  type="button"
                  onClick={() => navigate(step.tab)}
                  aria-current={isCurrent ? 'step' : undefined}
                  className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors ${
                    isCurrent
                      ? 'border-teal-600 bg-teal-600 text-white'
                      : done
                        ? 'border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300'
                        : 'border-zinc-300 bg-white text-zinc-500 hover:border-zinc-400 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-400'
                  }`}
                >
                  {done ? <Check className="h-3 w-3" aria-hidden /> : <span>{step.n}</span>}
                  {step.label}
                </button>
              </li>
            )
          })}
        </ol>
        {currentStep && (
          <div className="mt-4 rounded-lg bg-zinc-50 p-3 text-sm dark:bg-zinc-800/60">
            <p className="font-medium text-zinc-900 dark:text-zinc-50">
              {currentStep.label} — {currentStep.agent}
            </p>
            <p className="mt-0.5 text-zinc-600 dark:text-zinc-300">{currentStep.what}</p>
            <p className="mt-1 flex items-center gap-1 font-medium text-teal-700 dark:text-teal-300">
              Next: {currentStep.action}
              <ChevronRight className="h-4 w-4" aria-hidden />
            </p>
          </div>
        )}
        {task.status === 'failed' && (
          <p className="mt-3 text-sm text-rose-600 dark:text-rose-400">
            This task failed{task.error ? `: ${task.error}` : '.'} Re-attempt the failed step from
            its tab — or use Retry on the Tasks tab to restart the whole pipeline from discovery.
          </p>
        )}
      </CardBody>
    </Card>
  )
}
