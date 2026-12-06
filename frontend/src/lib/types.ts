/**
 * TypeScript mirrors of the backend Pydantic `*Out` models
 * (app/models/schemas.py). Field names match the API JSON exactly —
 * do not rename them here; rename at the display layer if needed.
 */

export interface Project {
  id: string
  name: string
  description?: string | null
  keywords?: string[] | null
  status: string
  created_at?: string | null
}

export interface Paper {
  id: string
  doi?: string | null
  title: string
  authors?: string[] | null
  journal?: string | null
  pub_date?: string | null
  pub_year?: number | null
  abstract?: string | null
  oa_url?: string | null
  pdf_path?: string | null
  status: string
  source_api?: string | null
  source_link?: string | null
  project_id?: string | null
  task_id?: string | null
  created_at?: string | null
}

export interface Evidence {
  id: string
  paper_id: string
  project_id?: string | null
  task_id?: string | null
  claim_text: string
  objective?: string | null
  method?: string | null
  sample_size?: string | null
  page_number?: number | null
  paragraph_quote?: string | null
  source_url?: string | null
  verification_state: string
  created_at?: string | null
}

export interface Task {
  task_id: string
  agent_name: string
  query: string
  project_id?: string | null
  status: string
  limit: number
  sources?: string[] | null
  execution_log: string
  error?: string | null
  duration_seconds?: number | null
  started_at?: string | null
  finished_at?: string | null
  created_at?: string | null
}

export interface Decision {
  id: string
  project_id: string
  task_id?: string | null
  decision_type: string
  details: Record<string, unknown>
  user_approved: boolean
  evidence_link?: string | null
  created_at?: string | null
}

export interface Activity {
  id: string
  project_id: string
  task_id?: string | null
  agent_name: string
  action: string
  evidence_link?: string | null
  created_at?: string | null
}

export interface Gap {
  id: string
  project_id: string
  task_id?: string | null
  gap_statement: string
  gap_type: string
  known_summary?: string | null
  unknown_summary?: string | null
  supporting_evidence: unknown[]
  counter_search_query?: string | null
  counter_search_results: unknown[]
  importance_score?: number | null
  feasibility_score?: number | null
  verification_status: string
  researcher_decision: string
  researcher_note?: string | null
  design_type?: string | null
  created_at?: string | null
}

export interface Protocol {
  id: string
  project_id: string
  task_id?: string | null
  gap_id: string
  design_type: string
  title: string
  research_questions: unknown[]
  hypotheses: unknown[]
  sections: Record<string, unknown>
  measurement_model: unknown[]
  ethics_checklist: unknown[]
  approval_checkpoint: Record<string, unknown>
  approval_status: string
  researcher_note?: string | null
  created_at?: string | null
}

export interface AuditFlag {
  id: string
  severity: string
  category: string
  claim_text?: string | null
  expected?: string | null
  found?: string | null
  passage_text?: string | null
  page_number?: number | null
  source_link?: string | null
  status: string
}

export interface AuditReport {
  id: string
  project_id: string
  task_id?: string | null
  protocol_id?: string | null
  overall_status: string
  summary: Record<string, unknown>
  flags: AuditFlag[]
  created_at?: string | null
}

export interface AnalysisRun {
  id: string
  project_id: string
  task_id?: string | null
  protocol_id?: string | null
  dataset_name?: string | null
  dataset_checksum?: string | null
  analysis_type: string
  analysis_config: Record<string, unknown>
  cleaning_report: Record<string, unknown>
  results: Record<string, unknown>
  script_path?: string | null
  approval_status: string
  researcher_note?: string | null
  created_at?: string | null
}

export interface Manuscript {
  id: string
  project_id: string
  task_id?: string | null
  protocol_id?: string | null
  title: string
  sections: Record<string, unknown>
  style_profile: Record<string, unknown>
  evidence_map: unknown[]
  docx_path?: string | null
  approval_status: string
  researcher_note?: string | null
  created_at?: string | null
}

export interface ReviewProject {
  id: string
  project_id: string
  task_id?: string | null
  title: string
  pico: Record<string, unknown>
  inclusion_criteria: unknown[]
  exclusion_criteria: unknown[]
  search_log: unknown[]
  screening: unknown[]
  prisma: Record<string, unknown>
  extractions: unknown[]
  rob: unknown[]
  meta_results?: Record<string, unknown> | null
  approval_status: string
  created_at?: string | null
}

export interface JournalMatch {
  id: string
  journal_name: string
  scope_summary?: string | null
  match_score?: number | null
  requirements: Record<string, unknown>
  apc_info?: string | null
  checked_date?: string | null
  source_link?: string | null
}

export interface ReviewerResponse {
  id: string
  reviewer?: string | null
  comment: string
  response: string
  manuscript_change: string
  status: string
}

export interface WatchTopic {
  id: string
  project_id: string
  name: string
  query: string
  sources: unknown[]
  schedule: string
  last_run?: string | null
  created_at?: string | null
}

export interface AlertItem {
  id: string
  project_id: string
  watch_id?: string | null
  paper_id?: string | null
  alert_type: string
  title: string
  reason?: string | null
  relevance_score?: number | null
  source_link?: string | null
  acknowledged: boolean
  created_at?: string | null
}

export interface ConceptNote {
  id: string
  project_id: string
  task_id?: string | null
  title: string
  source_domain?: string | null
  target_domain?: string | null
  bridge_concept?: string | null
  shared_mechanism?: string | null
  source_constructs: unknown[]
  target_application?: string | null
  required_adaptations: unknown[]
  source_citations: unknown[]
  target_citations: unknown[]
  feasibility: Record<string, unknown>
  novelty_status: string
  researcher_note?: string | null
  created_at?: string | null
}

export interface LlmStatus {
  configured: boolean
  model?: string | null
  base_url?: string | null
  last_error?: string | null
  note?: string | null
}

export interface DashboardStats {
  papers: number
  papers_by_status: Record<string, number>
  papers_need_upload: number
  evidence_items: number
  tasks_by_status: Record<string, number>
  tasks_need_approval: number
  tasks_need_upload: number
}

export interface AssistantAnswer {
  answer: string
  provenance?: string | null
  sources?: string[]
  screenshot_method?: string | null
  vision_error?: string | null
  screenshot_text?: string | null
}

export interface DiscoveryResult {
  query: string
  sources: string[]
  count: number
  need_upload: number
  papers: Paper[]
}

/** All 12 tabs of the app (the UI has 12, not 11 — Intel is the 12th). */
export type TabId =
  | 'home'
  | 'discovery'
  | 'evidence'
  | 'tasks'
  | 'gaps'
  | 'protocols'
  | 'audit'
  | 'analysis'
  | 'writing'
  | 'review'
  | 'journal'
  | 'intel'
