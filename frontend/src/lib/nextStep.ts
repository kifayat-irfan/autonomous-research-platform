/**
 * Guided next-step mapping (NextStepGuide): which pipeline step each tab
 * belongs to, what to do on that tab, and where the main button goes.
 * Pure functions over PIPELINE_STEPS / task status — no React, so the
 * mapping is unit-testable on its own.
 *
 * Tabs in the 9-step main path: discovery, evidence, gaps, protocols,
 * audit (steps 5 and 8 share the tab), analysis, writing, journal.
 * Home is the starting point; tasks, review and intel are off-path —
 * usable any time, and their button goes back to the current step.
 */
import { PIPELINE_STEPS, statusToStepIndex } from './phases'
import type { TabId, Task } from './types'

export type GuideKind = 'pipeline' | 'home' | 'offpath'

export interface NextStepInfo {
  kind: GuideKind
  /** 0-based pipeline step this tab belongs to (null for Home / off-path tabs). */
  stepIndex: number | null
  heading: string
  /** One plain-language line: what to do on this tab. */
  action: string
  /** Extra line shown under the action (start hint, wrap-up, …). */
  note: string | null
  /** Tab the main button goes to (null on the terminal Journal step). */
  nextTab: TabId | null
  /** Full label for the main button (null when there is no button). */
  buttonLabel: string | null
  /** True when this tab's step is already finished. */
  done: boolean
}

/** One plain-language line per pipeline step: what to do on that step's tab. */
export const STEP_ACTION: Record<string, string> = {
  discovery:
    'Search for papers about your research question, then start a task and let the pipeline work through them.',
  evidence: 'Open a paper, get its PDF, and approve the facts pulled from it.',
  gaps: 'Approve the gap that names a real mechanism, reject the rest, then move on to design.',
  protocol: 'Read the study plan and approve it before any data is collected.',
  audit: 'Run the check and fix anything marked as a serious problem.',
  analysis: 'Upload your data file, run the analysis, then approve the results.',
  writing: 'Read the draft and approve it, or ask for changes.',
  'final-audit':
    'Run the final check on the finished manuscript — if it passes, the task is verified.',
  journal:
    'Enter keywords, find matching journals, and check the best match on its official page.',
}

const OFFPATH_LABELS: Partial<Record<TabId, string>> = {
  tasks: 'Tasks',
  review: 'Review',
  intel: 'Intel',
}

const NO_TASK_NOTE =
  'No active task yet — create or pick a project and start a task from the Tasks tab first.'

const JOURNAL_WRAP_UP =
  'Pipeline complete — this is the last step. Once you’ve picked a journal, the work is done.'

/**
 * Which pipeline step a tab belongs to. Audit is two steps (5 and 8):
 * once the task is past the analysis step the Audit tab is the final audit.
 */
export function stepIndexForTab(tab: TabId, currentStep: number): number | null {
  switch (tab) {
    case 'discovery':
      return 0
    case 'evidence':
      return 1
    case 'gaps':
      return 2
    case 'protocols':
      return 3
    case 'audit':
      return currentStep >= 5 ? 7 : 4
    case 'analysis':
      return 5
    case 'writing':
      return 6
    case 'journal':
      return 8
    default:
      return null
  }
}

function stepHeading(stepIndex: number, done: boolean): string {
  const step = PIPELINE_STEPS[stepIndex]
  return done
    ? `✓ Step ${step.n} of ${PIPELINE_STEPS.length} — ${step.label} — Done`
    : `Step ${step.n} of ${PIPELINE_STEPS.length} — ${step.label}`
}

function forwardButton(stepIndex: number): { nextTab: TabId | null; buttonLabel: string | null } {
  const next = PIPELINE_STEPS[stepIndex + 1]
  if (!next) return { nextTab: null, buttonLabel: null }
  return { nextTab: next.tab, buttonLabel: `Next: Go to ${next.label}` }
}

function backToCurrentButton(current: number): { nextTab: TabId; buttonLabel: string } {
  const step = PIPELINE_STEPS[current]
  return { nextTab: step.tab, buttonLabel: `Back to Step ${step.n} — ${step.label}` }
}

export function getNextStep(tab: TabId, task: Task | null): NextStepInfo {
  const current = task ? statusToStepIndex(task.status) : -1

  if (tab === 'home') {
    if (!task || current < 0) {
      return {
        kind: 'home',
        stepIndex: null,
        heading: 'Start here',
        action:
          'Create or pick a project, then start a task from the Tasks tab — this guide will walk you through each step, one at a time.',
        note: null,
        nextTab: 'discovery',
        buttonLabel: 'Go to Discovery',
        done: false,
      }
    }
    const step = PIPELINE_STEPS[current]
    return {
      kind: 'home',
      stepIndex: current,
      heading: `Step ${step.n} of ${PIPELINE_STEPS.length} — ${step.label}`,
      action: 'Your task is on this step now — open it to keep going.',
      note: null,
      nextTab: step.tab,
      buttonLabel: `Go to Step ${step.n} — ${step.label}`,
      done: false,
    }
  }

  const offpathLabel = OFFPATH_LABELS[tab]
  if (offpathLabel) {
    const action =
      tab === 'tasks'
        ? 'This tab is not part of the main pipeline — use it any time to start tasks and approve each step.'
        : 'This tab is not part of the main pipeline — use it any time.'
    if (!task || current < 0) {
      return {
        kind: 'offpath',
        stepIndex: null,
        heading: `${offpathLabel} — not part of the main pipeline`,
        action,
        note: NO_TASK_NOTE,
        nextTab: 'discovery',
        buttonLabel: 'Go to Discovery',
        done: false,
      }
    }
    const back = backToCurrentButton(current)
    return {
      kind: 'offpath',
      stepIndex: null,
      heading: `${offpathLabel} — not part of the main pipeline`,
      action,
      note: null,
      nextTab: back.nextTab,
      buttonLabel: back.buttonLabel,
      done: false,
    }
  }

  // Pipeline tab.
  const stepIndex = stepIndexForTab(tab, current) ?? 0
  const step = PIPELINE_STEPS[stepIndex]
  const action = STEP_ACTION[step.id]
  const isJournal = stepIndex === PIPELINE_STEPS.length - 1

  if (!task) {
    const notes = [NO_TASK_NOTE]
    if (isJournal) notes.push(JOURNAL_WRAP_UP)
    // Journal is terminal: no next button, even with no task.
    return {
      kind: 'pipeline',
      stepIndex,
      heading: stepHeading(stepIndex, false),
      action,
      note: notes.join(' '),
      nextTab: isJournal ? null : forwardButton(stepIndex).nextTab,
      buttonLabel: isJournal ? null : forwardButton(stepIndex).buttonLabel,
      done: false,
    }
  }

  if (current < 0) {
    // Task exists but has no active step (e.g. failed): point at Tasks.
    return {
      kind: 'pipeline',
      stepIndex,
      heading: stepHeading(stepIndex, false),
      action,
      note: 'This task has no active step — check the Tasks tab to retry it or start a new one.',
      nextTab: 'tasks',
      buttonLabel: 'Go to Tasks',
      done: false,
    }
  }

  if (stepIndex < current) {
    const fwd = forwardButton(stepIndex)
    return {
      kind: 'pipeline',
      stepIndex,
      heading: stepHeading(stepIndex, true),
      action: 'Done — you already finished this step. Nothing to redo here.',
      note: null,
      nextTab: fwd.nextTab,
      buttonLabel: fwd.buttonLabel,
      done: true,
    }
  }

  if (stepIndex === current) {
    if (isJournal) {
      return {
        kind: 'pipeline',
        stepIndex,
        heading: stepHeading(stepIndex, false),
        action,
        note: JOURNAL_WRAP_UP,
        nextTab: null,
        buttonLabel: null,
        done: false,
      }
    }
    const fwd = forwardButton(stepIndex)
    return {
      kind: 'pipeline',
      stepIndex,
      heading: stepHeading(stepIndex, false),
      action,
      note: null,
      nextTab: fwd.nextTab,
      buttonLabel: fwd.buttonLabel,
      done: false,
    }
  }

  // This step comes later — send the user back to the current step.
  // Journal is terminal: it never gets a "Next" button, but the wrap-up
  // line still shows even before the task gets there.
  const back = backToCurrentButton(current)
  return {
    kind: 'pipeline',
    stepIndex,
    heading: stepHeading(stepIndex, false),
    action: `This step comes later — finish Step ${PIPELINE_STEPS[current].n} (${PIPELINE_STEPS[current].label}) first.`,
    note: isJournal ? JOURNAL_WRAP_UP : null,
    nextTab: back.nextTab,
    buttonLabel: back.buttonLabel,
    done: false,
  }
}
