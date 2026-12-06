/**
 * Pipeline phase machine (contract §16) + status badge colours (§0.1).
 * The wizard renders these 9 steps; the task's current status decides
 * which step is active.
 */
import type { TabId } from './types'

export interface PipelineStep {
  id: string
  n: number
  label: string
  agent: string
  tab: TabId
  /** Plain-language explanation for the non-technical client. */
  what: string
  /** What the user must do at this step. */
  action: string
}

export const PIPELINE_STEPS: PipelineStep[] = [
  {
    id: 'discovery', n: 1, label: 'Discovery', agent: 'Agent 1', tab: 'discovery',
    what: 'Find papers about your research question from Semantic Scholar and PubMed.',
    action: 'Run a search, or start a supervised task and let the pipeline search for you.',
  },
  {
    id: 'evidence', n: 2, label: 'Evidence', agent: 'Agent 2', tab: 'evidence',
    what: 'Read the papers and pull out the key facts — each one linked to its exact page.',
    action: 'Open a paper, parse its PDF, extract the evidence, then approve it.',
  },
  {
    id: 'gaps', n: 3, label: 'Gaps', agent: 'Agent 3', tab: 'gaps',
    what: 'Find what is still unknown — and check each gap against earlier work so only real gaps survive.',
    action: 'Review the gaps and approve the one worth studying.',
  },
  {
    id: 'protocol', n: 4, label: 'Protocol', agent: 'Agent 4', tab: 'protocols',
    what: 'Turn the approved gap into a study plan: questions, hypotheses and how to measure things.',
    action: 'Review the protocol and approve it before any data is collected.',
  },
  {
    id: 'audit', n: 5, label: 'Audit', agent: 'Agent 7', tab: 'audit',
    what: 'An independent check: are the claims backed by the papers? Serious problems block the pipeline.',
    action: 'Run the audit and fix anything flagged as high severity.',
  },
  {
    id: 'analysis', n: 6, label: 'Analysis', agent: 'Agent 5', tab: 'analysis',
    what: 'Analyse your data file (CSV). Every number is computed from your data, with a saved script.',
    action: 'Upload the CSV, run the analysis, then approve the results.',
  },
  {
    id: 'writing', n: 7, label: 'Writing', agent: 'Agent 6', tab: 'writing',
    what: 'Draft the manuscript using only your evidence, analyses and protocol — nothing is invented.',
    action: 'Read the draft and approve it, or ask for changes.',
  },
  {
    id: 'final-audit', n: 8, label: 'Final audit', agent: 'Agent 7', tab: 'audit',
    what: 'One last check of the finished manuscript before it is marked verified.',
    action: 'Run the final audit. If it passes, the task is verified.',
  },
  {
    id: 'journal', n: 9, label: 'Journal', agent: 'Agent 11', tab: 'journal',
    what: 'Find the best journal for your manuscript and prepare answers to reviewers.',
    action: 'Enter keywords, match journals, and check the top match on its official page.',
  },
]

/** Map a task status to the wizard step index (0-based). -1 = no active step. */
export function statusToStepIndex(status: string): number {
  switch (status) {
    case 'queued':
    case 'running':
    case 'needs_pdf_upload':
      return 0
    case 'needs_approval':
      return 1
    case 'verified':
      // Verified is either "evidence approved, ready for gaps" or the
      // finished state. The Tasks page disambiguates via gaps presence.
      return 2
    case 'needs_gap_approval':
      return 2
    case 'needs_protocol_approval':
      return 3
    case 'needs_analysis_approval':
      return 5
    case 'needs_manuscript_approval':
      return 6
    case 'blocked':
      return 4
    case 'failed':
      return -1
    default:
      return -1
  }
}

/** Tailwind classes for a status badge (contract §0.1). */
export function statusClasses(status: string): string {
  const green = new Set([
    'pdf_acquired', 'full_text_parsed', 'verified', 'researcher_approved',
    'challenged_pass', 'approved', 'pass',
  ])
  const blue = new Set(['oa_url_found', 'running'])
  const orange = new Set([
    'needs_pdf_upload', 'needs_approval', 'needs_review',
    'needs_gap_approval', 'needs_protocol_approval',
  ])
  const red = new Set([
    'extraction_failed', 'restricted', 'failed', 'rejected',
    'challenged_disproved', 'blocked', 'fail',
  ])
  if (green.has(status)) return 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300'
  if (blue.has(status)) return 'bg-sky-100 text-sky-800 dark:bg-sky-900/40 dark:text-sky-300'
  if (orange.has(status)) return 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300'
  if (red.has(status)) return 'bg-rose-100 text-rose-800 dark:bg-rose-900/40 dark:text-rose-300'
  return 'bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300'
}

/** Short id display, e.g. "d74b4f84" (contract §0.2). */
export function shortId(id: string | undefined | null): string {
  return (id ?? '').slice(0, 8)
}

/** Format an ISO date string for display; falls back to the raw value. */
export function fmtDate(iso: string | null | undefined): string {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleString()
}
