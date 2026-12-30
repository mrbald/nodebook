/** Limits shown to the reader before sending a topic to the signed-in CLI. */
export const RESEARCH_MODEL = 'gpt-6.2-astra'
export const RESEARCH_MAX_SOURCES = 5
export const RESEARCH_MAX_BRANCHES = 8
export const RESEARCH_MAX_SOURCES_PER_BRANCH = 3
export const RESEARCH_MAX_BROAD_CALLS = 1 + 2 * RESEARCH_MAX_BRANCHES
export const RESEARCH_TOPIC_LIMIT = 400
export const RESEARCH_SCOPE_LIMIT = 1000
export const RESEARCH_CANCELLED = 'Research run cancelled.'

export interface ResearchRequest {
  topic: string
  branchMode: 'choose' | 'decide' | 'all'
  scope: string
  /** For a follow-up, narrow the original topic and scope to this branch. */
  branch?: string
}

export interface ResearchProgress {
  phase: string
  done: number
  total: number
  branch?: string
}

export interface ResearchCoverage {
  covered: string[]
  uncovered: string[]
  deferred: string[]
}

export interface ResearchFinding {
  branch: string
  aspect?: string
  claim: string
  sourceIndex: number
  quote: string
  /** UTF-16 offsets into the saved clean text. */
  start: number
  end: number
}

export interface ResearchPreview {
  id: string
  topic: string
  sources: { url: string; title: string }[]
  findings: ResearchFinding[]
  startHere?: number
  gaps: string[]
  coverage?: ResearchCoverage
}
